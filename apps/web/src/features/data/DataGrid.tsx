import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { CellValue, WriteValue } from '@dbstudio/shared';
import { Grid, type CellPos, type GridApi, type GridSelection } from '@/components/grid/Grid';
import { selectionBounds } from '@/components/grid/selection';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu';
import { readClipboardText } from '@/lib/clipboard';
import { toast } from '@/lib/toast';
import { useSettings } from '@/stores/settings';
import { cn } from '@/lib/utils';
import { CellEditor, type MoveAfter } from './CellEditor';
import { GridMenu } from './GridMenu';
import { isDefaultMarker, needsDialog, type EditColumn } from './columns';
import { parseClipboard, planPaste, type PasteError } from './paste';
import { cellState, displayRow, insertRow, setCell, toggleDelete, type Pending } from './pending';
import { useDataEdits, usePending } from './store';
import type { EditTarget } from './useApply';

export interface DataGridProps {
  editKey: string;
  target: EditTarget;
  /** Visible columns in display order. */
  columns: EditColumn[];
  baseRows: CellValue[][];
  /** All result column names, in row order. */
  resultNames: string[];
  editable: boolean;
  selection: GridSelection | null;
  onSelectionChange(sel: GridSelection | null): void;
  apiRef: Ref<GridApi>;
  gridApi: () => GridApi | null;
  pinned?: number;
  widths?: Record<string, number>;
  onColumnResize?(name: string, width: number): void;
  onHeaderClick?(col: number, e: React.MouseEvent): void;
  headerSuffix?(col: number): ReactNode;
  /** Extra keyboard shortcuts of the host (apply, refresh…). */
  onKeyDown?(e: React.KeyboardEvent): boolean | void;
  /** Highlight for find matches. */
  isMatch?(pos: CellPos): boolean;
  /** Open the large value editor or the FK lookup for a cell (owned by the host). */
  onDialog(d: { kind: 'value' | 'lookup'; pos: CellPos }): void;
  /** Why the grid is read-only, shown when a paste is refused. */
  readOnlyMessage?: string;
  /**
   * Paste text once the grid can tell whether it is editable (`ready`): a query result that
   * switches to editing because the user pasted into it.
   */
  pasteRequest?: { id: number; text: string; selection: GridSelection };
  ready?: boolean;
}

export interface PendingPaste {
  data: string[][];
  start: CellPos;
  extra: number;
}

/** The shared Grid plus inline editing, pending-change highlights, paste and a context menu. */
export function DataGrid(p: DataGridProps) {
  const { t } = useTranslation();
  const pending = usePending(p.editKey);
  const update = useDataEdits((s) => s.update);
  const [editing, setEditing] = useState<{ pos: CellPos; initialText?: string } | null>(null);
  const setDialog = p.onDialog;
  const baseCount = p.baseRows.length;
  const rowCount = baseCount + (pending?.inserted.length ?? 0);

  const rowValues = (row: number) => displayRow(pending, p.baseRows, p.resultNames, row);
  const getRow = (row: number) => {
    const r = rowValues(row);
    return r && (p.columns.map((c) => r[c.index]) as CellValue[]);
  };
  const valueAt = (pos: CellPos) => rowValues(pos.row)?.[p.columns[pos.col]!.index];
  const canEdit = (pos: CellPos) =>
    p.editable && !p.columns[pos.col]?.readOnly && !pending?.deleted.includes(pos.row);

  const edit = (fn: (q: Pending) => Pending) => update(p.editKey, fn);
  const write = (pos: CellPos, v: WriteValue) =>
    edit((q) => setCell(q, p.baseRows, p.resultNames, pos.row, p.columns[pos.col]!.name, v));

  const startEdit = (pos: CellPos, initialText?: string) => {
    if (!canEdit(pos)) return;
    const col = p.columns[pos.col]!;
    if (needsDialog(col, valueAt(pos)) && initialText === undefined) {
      setDialog({ kind: 'value', pos });
      return;
    }
    setEditing({ pos, initialText });
  };

  const move = (pos: CellPos, dir: MoveAfter) => {
    const d = { down: [1, 0], up: [-1, 0], right: [0, 1], left: [0, -1] }[dir ?? 'down'] ?? [0, 0];
    const next = dir
      ? {
          row: Math.max(0, Math.min(rowCount - 1, pos.row + d[0]!)),
          col: Math.max(0, Math.min(p.columns.length - 1, pos.col + d[1]!)),
        }
      : pos;
    p.onSelectionChange({ anchor: next, focus: next });
    // Focus right away: keys typed straight after Enter/Tab must reach the grid, not the
    // editor that is being removed.
    p.gridApi()?.focus();
    requestAnimationFrame(() => p.gridApi()?.scrollTo(next));
  };

  const selectedRows = () => {
    if (!p.selection) return [];
    const b = selectionBounds(p.selection);
    return Array.from({ length: b.r1 - b.r0 + 1 }, (_, i) => b.r0 + i);
  };

  const selectedCells = (fn: (pos: CellPos) => void) => {
    if (!p.selection) return;
    const b = selectionBounds(p.selection);
    for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) fn({ row: r, col: c });
  };

  /** Set every selected editable cell in one undo step. */
  const setSelected = (v: WriteValue | ((col: EditColumn) => WriteValue)) =>
    edit((q) => {
      let out = q;
      selectedCells((pos) => {
        if (!canEdit(pos)) return;
        const col = p.columns[pos.col]!;
        out = setCell(
          out,
          p.baseRows,
          p.resultNames,
          pos.row,
          col.name,
          typeof v === 'function' ? v(col) : v,
        );
      });
      return out;
    });

  const addRow = (values: Record<string, WriteValue> = {}) => {
    edit((q) => insertRow(q, values));
    const pos = { row: rowCount, col: 0 };
    requestAnimationFrame(() => move(pos, null));
  };

  const duplicateRow = () => {
    const row = p.selection?.focus.row;
    if (row === undefined) return;
    const values = rowValues(row);
    if (!values) return;
    const copy: Record<string, WriteValue> = {};
    // Keys and generated columns are left to the database.
    for (const c of p.columns)
      if (!c.readOnly && !p.target.keyColumns?.includes(c.name) && values[c.index] !== undefined)
        copy[c.name] = values[c.index] as WriteValue;
    addRow(copy);
  };

  /* ---------- paste: one cell, or a block from a spreadsheet (one undo step) ---------- */
  const nullAsNull = useSettings((s) => s.pasteNullAsNull);
  const [pasteErrors, setPasteErrors] = useState<Map<string, PasteError>>(new Map());
  const [askRows, setAskRows] = useState<PendingPaste | null>(null);

  const runPaste = ({ data, start }: PendingPaste, addRows: boolean) => {
    const plan = planPaste({
      data,
      start,
      columns: p.columns,
      baseRows: p.baseRows,
      resultNames: p.resultNames,
      rowCount,
      deleted: pending?.deleted ?? [],
      nullAsNull,
      addRows,
    });
    if (plan.applied) edit(plan.apply);
    setPasteErrors(plan.errors);
    if (plan.errors.size) toast.error(t('data.pasteInvalidSome', { count: plan.errors.size }));
    const width = Math.max(...data.map((r) => r.length));
    const last = addRows
      ? start.row + data.length - 1
      : Math.min(rowCount - 1, start.row + data.length - 1);
    p.onSelectionChange({
      anchor: start,
      focus: { row: last, col: Math.min(p.columns.length - 1, start.col + width - 1) },
    });
  };

  const paste = (text: string, sel: GridSelection | null = p.selection) => {
    if (!sel) return;
    if (!p.editable) {
      toast.info(p.readOnlyMessage ?? t('data.pasteReadOnly'));
      return;
    }
    const b = selectionBounds(sel);
    let data = parseClipboard(text);
    // One value into a selected range fills the range.
    if (data.length === 1 && data[0]!.length === 1 && (b.r1 > b.r0 || b.c1 > b.c0))
      data = Array.from({ length: b.r1 - b.r0 + 1 }, () =>
        Array.from({ length: b.c1 - b.c0 + 1 }, () => data[0]![0]!),
      );
    const start = { row: b.r0, col: b.c0 };
    const extra = start.row + data.length - rowCount;
    if (extra > 0) setAskRows({ data, start, extra });
    else runPaste({ data, start, extra: 0 }, false);
  };

  // A paste that arrived before the grid knew whether it may edit (query results).
  const handledPaste = useRef<number | null>(null);
  const latestPaste = useRef(paste);
  useEffect(() => {
    latestPaste.current = paste;
  });
  useEffect(() => {
    const req = p.pasteRequest;
    if (!req || !p.ready || handledPaste.current === req.id) return;
    handledPaste.current = req.id;
    latestPaste.current(req.text, req.selection);
  }, [p.pasteRequest, p.ready]);

  const onKeyDown = (e: React.KeyboardEvent, sel: GridSelection | null): boolean | void => {
    if (p.onKeyDown?.(e)) return true;
    const mod = e.metaKey || e.ctrlKey;
    if (!sel || !p.editable) return;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      useDataEdits.getState().undoLast(p.editKey);
      return true;
    }
    if (mod && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      edit((q) => toggleDelete(q, baseCount, selectedRows()));
      return true;
    }
    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      startEdit(sel.focus);
      return true;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      startEdit(sel.focus, '');
      return true;
    }
    if (e.key.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(sel.focus, e.key);
      return true;
    }
  };

  const renderCell = (pos: CellPos, value: CellValue | undefined): ReactNode => {
    const col = p.columns[pos.col]!;
    if (editing && editing.pos.row === pos.row && editing.pos.col === pos.col) {
      return (
        <CellEditor
          column={col}
          value={valueAt(pos)}
          initialText={editing.initialText}
          onCommit={(v, dir) => {
            setEditing(null);
            write(pos, v);
            move(pos, dir);
          }}
          onCancel={() => {
            setEditing(null);
            move(pos, null);
          }}
          onOpenDialog={() => {
            setEditing(null);
            setDialog({ kind: 'value', pos });
          }}
          onLookup={
            col.fk ? () => (setEditing(null), setDialog({ kind: 'lookup', pos })) : undefined
          }
        />
      );
    }
    if (value === undefined && pos.row >= baseCount)
      return <span className="italic text-muted-foreground">{t('data.defaultValue')}</span>;
    if (isDefaultMarker(value))
      return <span className="italic text-muted-foreground">DEFAULT</span>;
    return undefined;
  };

  const cellClassName = (pos: CellPos) => {
    if (p.isMatch?.(pos)) return 'bg-yellow-300/50 dark:bg-yellow-500/30';
    if (pasteErrors.has(`${pos.row}:${pos.col}`))
      return 'outline outline-2 -outline-offset-2 outline-destructive bg-destructive/10';
    const state = cellState(pending, baseCount, pos.row, p.columns[pos.col]!.name);
    if (editing?.pos.row === pos.row && editing.pos.col === pos.col) return 'p-0';
    return state === 'edited'
      ? 'bg-amber-200/60 dark:bg-amber-500/25'
      : state === 'deleted'
        ? 'bg-destructive/10 text-muted-foreground line-through'
        : state === 'inserted'
          ? 'bg-emerald-500/12'
          : undefined;
  };

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="h-full min-h-0">
            <Grid
              aria-label={p.target.table.name}
              apiRef={p.apiRef}
              columns={p.columns}
              rowCount={rowCount}
              getRow={getRow}
              pinned={p.pinned}
              widths={p.widths}
              onColumnResize={p.onColumnResize}
              onHeaderClick={p.onHeaderClick}
              headerSuffix={p.headerSuffix}
              selection={p.selection}
              onSelectionChange={p.onSelectionChange}
              onCellDoubleClick={(pos) => startEdit(pos)}
              renderCell={renderCell}
              cellClassName={cellClassName}
              cellProps={(pos) => {
                const err = pasteErrors.get(`${pos.row}:${pos.col}`);
                return err
                  ? { title: t(`data.pasteInvalid.${err}`), 'data-paste-error': err }
                  : undefined;
              }}
              rowClassName={(r) =>
                cn(
                  r >= baseCount && 'data-inserted',
                  pending?.deleted.includes(r) && 'data-deleted',
                )
              }
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text/plain');
                if (text) {
                  e.preventDefault();
                  paste(text);
                }
              }}
            />
          </div>
        </ContextMenuTrigger>
        <GridMenu
          target={p.target}
          editable={p.editable}
          columns={p.columns}
          selection={p.selection}
          rowValues={rowValues}
          baseCount={baseCount}
          canEditFocus={Boolean(p.selection && canEdit(p.selection.focus))}
          focusColumn={p.selection ? p.columns[p.selection.focus.col] : undefined}
          onSetSelected={setSelected}
          onEdit={() => p.selection && startEdit(p.selection.focus)}
          onOpenEditor={() => p.selection && setDialog({ kind: 'value', pos: p.selection.focus })}
          onLookup={() => p.selection && setDialog({ kind: 'lookup', pos: p.selection.focus })}
          onAddRow={() => addRow()}
          onDuplicateRow={duplicateRow}
          onToggleDelete={() => edit((q) => toggleDelete(q, baseCount, selectedRows()))}
          onPaste={() =>
            void readClipboardText().then(
              (text) => paste(text),
              () => toast.error(t('data.clipboardFailed')),
            )
          }
          readOnlyHint={p.readOnlyMessage ?? t('data.pasteReadOnlyHint')}
        />
      </ContextMenu>
      {askRows && (
        <ConfirmDialog
          title={t('data.pasteAddRowsTitle')}
          confirmLabel={t('data.pasteAddRowsConfirm')}
          onConfirm={() => {
            runPaste(askRows, true);
            setAskRows(null);
          }}
          onClose={() => setAskRows(null)}
        >
          {t('data.pasteAddRows', { count: askRows.extra })}
        </ConfirmDialog>
      )}
    </>
  );
}
