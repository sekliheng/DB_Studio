import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Lock,
  PanelRight,
  Plus,
  Search,
  Table2,
  Trash2,
  Undo2,
  X,
  FileText,
} from 'lucide-react';
import type { CellValue, ResultColumn, TableStructure, WriteValue } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { formatCell } from '@/components/grid/format';
import type { CellPos, GridApi, GridSelection } from '@/components/grid/Grid';
import { selectionBounds } from '@/components/grid/selection';
import { isCommand } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useSettings } from '@/stores/settings';
import { ColumnsMenu } from './ColumnsMenu';
import { DataGrid } from './DataGrid';
import { FindBar } from './FindBar';
import { FkLookupDialog } from './FkLookupDialog';
import { FormView } from './FormView';
import { ValueEditorDialog } from './ValueEditorDialog';
import { editColumns, isDefaultMarker } from './columns';
import { findMatches, replaceIn, type FindOptions } from './find';
import {
  cellState,
  displayRow,
  insertRow,
  isDirty,
  pendingCount,
  setCell,
  toggleDelete,
} from './pending';
import { loadWidths, saveWidths, useDataEdits, usePending } from './store';
import { useApply, type EditTarget } from './useApply';
import { layoutColumns, type ColumnLayout } from './view';

export type ReadOnlyReason = 'noKey' | 'readOnlyConnection' | 'viewer' | 'notTable';

export interface TableEditorView {
  mode?: 'grid' | 'form';
  detail?: boolean;
  layout?: ColumnLayout;
}

export interface TableEditorProps {
  editKey: string;
  target: EditTarget;
  resultColumns: ResultColumn[];
  baseRows: CellValue[][];
  structure?: TableStructure;
  readOnlyReason?: ReadOnlyReason;
  view: TableEditorView;
  onViewChange(v: TableEditorView): void;
  onApplied(): void;
  /** Host toolbar items before / after the edit controls (filter, refresh…). */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Shown above the grid (filter builder). */
  banner?: ReactNode;
  onHeaderClick?(column: string, e: React.MouseEvent): void;
  headerSuffix?(column: string): ReactNode;
  /** Host shortcuts (refresh…); return true when handled. */
  onKeyDown?(e: React.KeyboardEvent): boolean | void;
  /** Width memory scope (connection + table). */
  widthScope: string;
  /**
   * Handle ⌘S / ⌘F anywhere in the window (the data tab, which is the only mounted tab).
   * Embedded editors (query results) only handle them while focused.
   */
  globalShortcuts?: boolean;
  /** Text pasted into the result before it switched to editing; applied once the table loads. */
  pasteRequest?: { id: number; text: string; selection: GridSelection };
}

type DialogState = { kind: 'value' | 'lookup'; pos: CellPos } | null;

/**
 * Editing surface shared by the table data tab and editable query results: toolbar, grid or
 * form view, row detail panel, find & replace, value dialogs and the apply flow.
 */
export function TableEditor(p: TableEditorProps) {
  const { t } = useTranslation();
  const nullDisplay = useSettings((s) => s.nullDisplay);
  const pending = usePending(p.editKey);
  const update = useDataEdits((s) => s.update);
  const [sel, setSel] = useState<GridSelection | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [find, setFind] = useState<FindOptions & { open: boolean }>({
    open: false,
    text: '',
    matchCase: false,
  });
  const [replacement, setReplacement] = useState('');
  const [matchIdx, setMatchIdx] = useState(0);
  const [widths, setWidths] = useState(() => loadWidths(p.widthScope));
  const gridApi = useRef<GridApi>(null);

  const editable = !p.readOnlyReason && Boolean(p.target.keyColumns);
  const readOnlyMessage = p.readOnlyReason
    ? t(`data.readOnly.${p.readOnlyReason}`)
    : editable
      ? undefined
      : t('data.readOnly.noKey');
  const resultNames = useMemo(() => p.resultColumns.map((c) => c.name), [p.resultColumns]);
  const allColumns = useMemo(
    () => editColumns(p.resultColumns, p.structure),
    [p.resultColumns, p.structure],
  );
  const visibleNames = layoutColumns(resultNames, p.view.layout ?? {});
  const columns = visibleNames.map((n) => allColumns.find((c) => c.name === n)!);
  const pinned = visibleNames.filter((n) => p.view.layout?.pinned?.includes(n)).length;
  const baseCount = p.baseRows.length;
  const rowCount = baseCount + (pending?.inserted.length ?? 0);
  const mode = p.view.mode ?? 'grid';
  const focusRow = Math.min(sel?.focus.row ?? 0, Math.max(0, rowCount - 1));

  const rowValues = (row: number) => displayRow(pending, p.baseRows, resultNames, row);
  const canEdit = (row: number, col: { readOnly: boolean }) =>
    editable && !col.readOnly && !pending?.deleted.includes(row);
  const write = (pos: CellPos, v: WriteValue) =>
    update(p.editKey, (q) =>
      setCell(q, p.baseRows, resultNames, pos.row, columns[pos.col]!.name, v),
    );

  const apply = useApply(p.editKey, p.target, p.baseRows, resultNames, p.onApplied);

  /* ---------- find & replace (over loaded rows, visible columns) ---------- */
  const textAt = (pos: CellPos) => {
    const v = rowValues(pos.row)?.[columns[pos.col]!.index];
    if (v === undefined || isDefaultMarker(v)) return undefined;
    return formatCell(v as CellValue, nullDisplay, Infinity).text;
  };
  const matches = find.open ? findMatches(rowCount, columns.length, textAt, find) : [];
  const current = matches.length ? Math.min(matchIdx, matches.length - 1) : 0;
  const matchSet = new Set(matches.map((m) => `${m.row}:${m.col}`));
  const goTo = (pos: CellPos) => {
    setSel({ anchor: pos, focus: pos });
    gridApi.current?.scrollTo(pos);
  };
  const nextMatch = (dir: 1 | -1) => {
    if (!matches.length) return;
    const i = (current + dir + matches.length) % matches.length;
    setMatchIdx(i);
    goTo(matches[i]!);
  };
  const replaceAt = (list: CellPos[]) =>
    update(p.editKey, (q) => {
      let out = q;
      for (const pos of list) {
        const col = columns[pos.col]!;
        const v = displayRow(out, p.baseRows, resultNames, pos.row)?.[col.index];
        if (typeof v !== 'string' || !canEdit(pos.row, col)) continue;
        out = setCell(
          out,
          p.baseRows,
          resultNames,
          pos.row,
          col.name,
          replaceIn(v, find, replacement),
        );
      }
      return out;
    });

  /* ---------- toolbar actions ---------- */
  const addRow = () => {
    update(p.editKey, (q) => insertRow(q));
    // Select the new row's first cell and focus the grid, so typing fills it in.
    const pos = { row: rowCount, col: 0 };
    setSel({ anchor: pos, focus: pos });
    if (mode === 'grid') gridApi.current?.focus();
    requestAnimationFrame(() => gridApi.current?.scrollTo(pos));
  };
  const deleteSelected = () => {
    if (!sel) return;
    const b = selectionBounds(sel);
    const rows = Array.from({ length: b.r1 - b.r0 + 1 }, (_, i) => b.r0 + i);
    update(p.editKey, (q) => toggleDelete(q, baseCount, rows));
  };
  const discard = () => useDataEdits.getState().discard(p.editKey);

  const shortcuts = (e: React.KeyboardEvent): boolean | void => {
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (isCommand(e, 'save')) {
      e.preventDefault();
      void apply.start();
      return true;
    }
    if (mod && k === 'f') {
      e.preventDefault();
      setFind((f) => ({ ...f, open: true }));
      return true;
    }
    return p.onKeyDown?.(e);
  };

  const latestShortcuts = useRef(shortcuts);
  useLayoutEffect(() => {
    latestShortcuts.current = shortcuts;
  });
  useEffect(() => {
    if (!p.globalShortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const find = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f';
      // Already handled inside the grid, or a dialog owns the keyboard.
      if (e.defaultPrevented || !(find || isCommand(e, 'save'))) return;
      if (document.querySelector('[role="dialog"]')) return;
      latestShortcuts.current(e as unknown as React.KeyboardEvent);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.globalShortcuts]);

  const dirty = isDirty(pending);
  const count = pendingCount(pending);
  const dialogCol = dialog ? columns[dialog.pos.col] : undefined;

  const form = (compact: boolean) => (
    <FormView
      compact={compact}
      columns={columns}
      row={focusRow}
      rowCount={rowCount}
      values={rowCount ? rowValues(focusRow) : undefined}
      canEdit={(c) => canEdit(focusRow, c)}
      stateOf={(c) => cellState(pending, baseCount, focusRow, c.name)}
      onChange={(c, v) => write({ row: focusRow, col: columns.indexOf(c) }, v)}
      onNavigate={(row) => goTo({ row, col: sel?.focus.col ?? 0 })}
      onOpenEditor={(c) =>
        setDialog({ kind: 'value', pos: { row: focusRow, col: columns.indexOf(c) } })
      }
      onLookup={(c) =>
        setDialog({ kind: 'lookup', pos: { row: focusRow, col: columns.indexOf(c) } })
      }
    />
  );

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDownCapture={(e) => {
        // Save / find also work from the form view and the toolbar.
        const find = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f';
        if (!p.globalShortcuts && (find || isCommand(e, 'save'))) shortcuts(e);
      }}
    >
      <div
        className="flex shrink-0 flex-wrap items-center gap-0.5 border-b px-1.5 py-1"
        role="toolbar"
        aria-label={t('data.toolbar')}
      >
        {p.leading}
        {editable && (
          <>
            <Button size="sm" variant="ghost" onClick={addRow} title={t('data.addRow')}>
              <Plus /> {t('data.addRow')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={deleteSelected}
              disabled={!sel}
              title={t('data.deleteRows')}
            >
              <Trash2 /> {t('data.deleteRows')}
            </Button>
            <span className="mx-1 h-4 w-px bg-border" />
            <Button
              size="sm"
              onClick={() => void apply.start()}
              disabled={!dirty}
              title={`${t('data.apply')} (⌘S)`}
            >
              <Check /> {t('data.apply')}
              {count > 0 && (
                <span className="rounded bg-primary-foreground/20 px-1 tabular-nums">{count}</span>
              )}
            </Button>
            <Button size="sm" variant="ghost" onClick={discard} disabled={!dirty}>
              <X /> {t('data.discard')}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t('data.undo')}
              title={`${t('data.undo')} (⌘Z)`}
              disabled={!dirty}
              onClick={() => useDataEdits.getState().undoLast(p.editKey)}
            >
              <Undo2 />
            </Button>
            <span className="mx-1 h-4 w-px bg-border" />
          </>
        )}
        <Button
          size="icon"
          variant={find.open ? 'secondary' : 'ghost'}
          aria-label={t('data.find')}
          title={`${t('data.find')} (⌘F)`}
          onClick={() => setFind((f) => ({ ...f, open: !f.open }))}
        >
          <Search />
        </Button>
        <ColumnsMenu
          all={resultNames}
          layout={p.view.layout ?? {}}
          onChange={(layout) => p.onViewChange({ ...p.view, layout })}
        />
        <div
          className="ml-1 flex rounded-md border p-0.5"
          role="radiogroup"
          aria-label={t('data.viewMode')}
        >
          {(['grid', 'form'] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={mode === m}
              title={t(`data.mode.${m}`)}
              onClick={() => p.onViewChange({ ...p.view, mode: m })}
              className={cn(
                'rounded px-1.5 py-0.5',
                mode === m ? 'bg-muted' : 'text-muted-foreground',
              )}
            >
              {m === 'grid' ? <Table2 className="size-3.5" /> : <FileText className="size-3.5" />}
            </button>
          ))}
        </div>
        {mode === 'grid' && (
          <Button
            size="icon"
            variant={p.view.detail ? 'secondary' : 'ghost'}
            aria-label={t('data.detailPanel')}
            title={t('data.detailPanel')}
            onClick={() => p.onViewChange({ ...p.view, detail: !p.view.detail })}
          >
            <PanelRight />
          </Button>
        )}
        {p.trailing}
      </div>
      {p.readOnlyReason && (
        <div
          className="flex items-center gap-1.5 border-b bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300"
          role="note"
        >
          <Lock className="size-3.5" /> {t(`data.readOnly.${p.readOnlyReason}`)}
        </div>
      )}
      {p.banner}
      {find.open && (
        <FindBar
          options={find}
          replacement={replacement}
          current={current}
          total={matches.length}
          canReplace={editable}
          onChange={(o) => {
            setFind({ ...find, ...o });
            setMatchIdx(0);
          }}
          onReplacementChange={setReplacement}
          onNext={nextMatch}
          onReplace={() => matches[current] && replaceAt([matches[current]!])}
          onReplaceAll={() => replaceAt(matches)}
          onClose={() => {
            setFind({ ...find, open: false });
            gridApi.current?.focus();
          }}
        />
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          {mode === 'form' ? (
            form(false)
          ) : (
            <DataGrid
              editKey={p.editKey}
              target={p.target}
              columns={columns}
              baseRows={p.baseRows}
              resultNames={resultNames}
              editable={editable}
              selection={sel}
              onSelectionChange={setSel}
              apiRef={gridApi}
              gridApi={() => gridApi.current}
              pinned={pinned}
              widths={widths}
              onColumnResize={(name, w) => {
                const next = { ...widths, [name]: w };
                setWidths(next);
                saveWidths(p.widthScope, next);
              }}
              onHeaderClick={p.onHeaderClick && ((i, e) => p.onHeaderClick!(columns[i]!.name, e))}
              headerSuffix={p.headerSuffix && ((i) => p.headerSuffix!(columns[i]!.name))}
              onKeyDown={shortcuts}
              isMatch={find.open ? (pos) => matchSet.has(`${pos.row}:${pos.col}`) : undefined}
              onDialog={setDialog}
              readOnlyMessage={readOnlyMessage}
              pasteRequest={p.pasteRequest}
              ready={Boolean(p.structure || p.readOnlyReason)}
            />
          )}
        </div>
        {mode === 'grid' && p.view.detail && (
          <aside className="w-80 shrink-0 border-l" aria-label={t('data.detailPanel')}>
            {form(true)}
          </aside>
        )}
      </div>
      {dialog?.kind === 'value' && dialogCol && (
        <ValueEditorDialog
          column={dialogCol}
          value={rowValues(dialog.pos.row)?.[dialogCol.index]}
          readOnly={!canEdit(dialog.pos.row, dialogCol)}
          onClose={() => setDialog(null)}
          onSave={(v) => {
            write(dialog.pos, v);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'lookup' && dialogCol?.fk && (
        <FkLookupDialog
          connectionId={p.target.connectionId}
          table={p.target.table}
          fk={dialogCol.fk}
          onClose={() => setDialog(null)}
          onPick={(v) => {
            write(dialog.pos, v);
            setDialog(null);
          }}
        />
      )}
      {apply.dialog}
    </div>
  );
}
