import { useTranslation } from 'react-i18next';
import {
  ClipboardPaste,
  Copy,
  CopyPlus,
  Link2,
  Maximize2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { CellValue, RowChange, WriteValue } from '@dbstudio/shared';
import type { GridSelection } from '@/components/grid/Grid';
import { selectionBounds } from '@/components/grid/selection';
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@/components/ui/context-menu';
import { copyText } from '@/lib/clipboard';
import { toast } from '@/lib/toast';
import { applyChanges } from './api';
import type { EditColumn } from './columns';
import { formatRows, type CopyFormat, type TextCopyFormat } from './copy-as';
import type { EditTarget } from './useApply';

interface Props {
  target: EditTarget;
  editable: boolean;
  columns: EditColumn[];
  selection: GridSelection | null;
  baseCount: number;
  rowValues(row: number): (CellValue | WriteValue | undefined)[] | undefined;
  canEditFocus: boolean;
  focusColumn?: EditColumn;
  onSetSelected(v: WriteValue | ((c: EditColumn) => WriteValue)): void;
  onEdit(): void;
  onOpenEditor(): void;
  onLookup(): void;
  onAddRow(): void;
  onDuplicateRow(): void;
  onToggleDelete(): void;
  onPaste(): void;
  /** Tooltip of the disabled Paste item in a read-only grid. */
  readOnlyHint?: string;
}

const TEXT_FORMATS: TextCopyFormat[] = ['tsv', 'tsvHeader', 'csv', 'json', 'markdown'];

export function GridMenu(p: Props) {
  const { t } = useTranslation();
  const sel = p.selection;
  const nullable = p.focusColumn?.def?.nullable !== false;

  const copy = async (format: CopyFormat) => {
    if (!sel) return;
    const b = selectionBounds(sel);
    const rows: number[] = [];
    for (let r = b.r0; r <= b.r1; r++) rows.push(r);
    const cols = p.columns.slice(b.c0, b.c1 + 1);
    try {
      if (format === 'insert' || format === 'update') {
        const changes = sqlChanges(format, rows, cols);
        if (!changes.length) return;
        const r = await applyChanges(p.target.connectionId, {
          table: p.target.table,
          changes,
          sessionKey: p.target.sessionKey,
          preview: true,
        });
        await copyText(r.statements.map((s) => `${s};`).join('\n'), t('data.copied'));
        return;
      }
      const data = rows.map((r) => {
        const v = p.rowValues(r) ?? [];
        return cols.map((c) => v[c.index]);
      });
      await copyText(
        formatRows(
          format,
          cols.map((c) => c.name),
          data,
        ),
        t('data.copied'),
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  /** INSERT uses every column of the selected rows; UPDATE sets the selected columns by key. */
  const sqlChanges = (kind: 'insert' | 'update', rows: number[], cols: EditColumn[]): RowChange[] =>
    rows.flatMap((r): RowChange[] => {
      const v = p.rowValues(r);
      if (!v) return [];
      const pick = (list: EditColumn[]) =>
        Object.fromEntries(
          list
            .filter((c) => !c.readOnly && v[c.index] !== undefined)
            .map((c) => [c.name, v[c.index] as WriteValue]),
        );
      if (kind === 'insert') return [{ kind: 'insert', values: pick(p.columns) }];
      const keys = p.target.keyColumns ?? [];
      const key = Object.fromEntries(
        keys.map((k) => [
          k,
          (v[p.columns.find((c) => c.name === k)?.index ?? -1] ?? null) as WriteValue,
        ]),
      );
      return [{ kind: 'update', key, values: pick(cols.filter((c) => !keys.includes(c.name))) }];
    });

  const keysVisible = (p.target.keyColumns ?? []).every((k) => p.columns.some((c) => c.name === k));
  return (
    <ContextMenuContent>
      <ContextMenuItem disabled={!sel} onSelect={() => void copy('tsv')} shortcut="⌘C">
        <Copy /> {t('common.copy')}
      </ContextMenuItem>
      <ContextMenuSub>
        <ContextMenuSubTrigger disabled={!sel}>
          <Copy /> {t('data.copyAs')}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {TEXT_FORMATS.map((f) => (
            <ContextMenuItem key={f} onSelect={() => void copy(f)}>
              {t(`data.format.${f}`)}
            </ContextMenuItem>
          ))}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => void copy('insert')}>
            {t('data.format.insert')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!p.target.keyColumns || !keysVisible}
            onSelect={() => void copy('update')}
          >
            {t('data.format.update')}
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem
        disabled={!p.editable || !sel}
        onSelect={p.onPaste}
        shortcut="⌘V"
        title={p.editable ? undefined : p.readOnlyHint}
      >
        <ClipboardPaste /> {t('data.paste')}
      </ContextMenuItem>
      {p.editable && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!p.canEditFocus} onSelect={p.onEdit} shortcut="F2">
            <Pencil /> {t('data.editCell')}
          </ContextMenuItem>
          <ContextMenuItem disabled={!p.canEditFocus} onSelect={p.onOpenEditor}>
            <Maximize2 /> {t('data.openEditor')}
          </ContextMenuItem>
          {p.focusColumn?.fk && (
            <ContextMenuItem disabled={!p.canEditFocus} onSelect={p.onLookup}>
              <Link2 /> {t('data.lookup')}
            </ContextMenuItem>
          )}
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={!sel}>{t('data.setValue')}</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem disabled={!nullable} onSelect={() => p.onSetSelected(null)}>
                {t('data.setNull')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => p.onSetSelected('')}>
                {t('data.setEmpty')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => p.onSetSelected({ $default: true })}>
                {t('data.setDefault')}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={p.onAddRow}>
            <Plus /> {t('data.addRow')}
          </ContextMenuItem>
          <ContextMenuItem disabled={!sel} onSelect={p.onDuplicateRow}>
            <CopyPlus /> {t('data.duplicateRow')}
          </ContextMenuItem>
          <ContextMenuItem destructive disabled={!sel} onSelect={p.onToggleDelete} shortcut="⌘⌫">
            <Trash2 /> {t('data.deleteRows')}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}
