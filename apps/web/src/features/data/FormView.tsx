import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Link2, Maximize2 } from 'lucide-react';
import type { CellValue, WriteValue } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { formatCell } from '@/components/grid/format';
import { cn } from '@/lib/utils';
import { useSettings } from '@/stores/settings';
import { fromEditText, isDefaultMarker, needsDialog, toEditText, type EditColumn } from './columns';
import type { CellState } from './pending';

export interface FormViewProps {
  columns: EditColumn[];
  row: number;
  rowCount: number;
  values: (CellValue | WriteValue | undefined)[] | undefined;
  canEdit(col: EditColumn): boolean;
  stateOf(col: EditColumn): CellState;
  onChange(col: EditColumn, v: WriteValue): void;
  onNavigate(row: number): void;
  onOpenEditor(col: EditColumn): void;
  onLookup(col: EditColumn): void;
  /** Narrow layout for the side panel. */
  compact?: boolean;
}

const NULL_OPTION = '\u0000null';

/** One record at a time: label + editor per column. */
export function FormView(p: FormViewProps) {
  const { t } = useTranslation();
  const nullDisplay = useSettings((s) => s.nullDisplay);
  if (!p.values)
    return <p className="p-4 text-sm text-muted-foreground">{t('data.noRowSelected')}</p>;
  return (
    <div className="flex h-full flex-col" data-testid="form-view">
      <div className="flex items-center gap-1 border-b px-2 py-1 text-xs">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('data.prevRecord')}
          disabled={p.row <= 0}
          onClick={() => p.onNavigate(p.row - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="tabular-nums text-muted-foreground">
          {t('data.recordOf', { n: p.row + 1, total: p.rowCount })}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('data.nextRecord')}
          disabled={p.row >= p.rowCount - 1}
          onClick={() => p.onNavigate(p.row + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <div
        className={cn(
          'min-h-0 flex-1 overflow-auto p-3',
          p.compact
            ? 'space-y-2'
            : 'grid grid-cols-[minmax(8rem,14rem)_1fr] items-start gap-x-3 gap-y-1.5',
        )}
      >
        {p.columns.map((col) => {
          const v = p.values![col.index];
          const editable = p.canEdit(col);
          const state = p.stateOf(col);
          const label = (
            <label
              htmlFor={`f-${p.row}-${col.index}`}
              className={cn('truncate pt-1.5 text-xs font-medium', p.compact && 'block pt-0')}
              title={`${col.name} (${col.dataType})`}
            >
              {col.name}{' '}
              <span className="ml-1 font-normal text-muted-foreground">{col.dataType}</span>
            </label>
          );
          const big = needsDialog(col, v);
          const options =
            col.def?.enumValues ?? (col.family === 'boolean' ? ['true', 'false'] : undefined);
          const cls = cn(
            'h-7 w-full rounded-md border border-input bg-background px-2 text-xs disabled:opacity-70',
            state === 'edited' && 'bg-amber-200/60 dark:bg-amber-500/25',
            state === 'inserted' && 'bg-emerald-500/12',
            state === 'deleted' && 'line-through',
          );
          let field: React.ReactNode;
          if (big || isDefaultMarker(v)) {
            field = (
              <div className="flex items-center gap-1">
                <span className={cn(cls, 'flex items-center truncate text-muted-foreground')}>
                  {isDefaultMarker(v)
                    ? 'DEFAULT'
                    : formatCell(v as CellValue, nullDisplay, 120).text}
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('data.openEditor')}
                  onClick={() => p.onOpenEditor(col)}
                >
                  <Maximize2 />
                </Button>
              </div>
            );
          } else if (options) {
            field = (
              <select
                id={`f-${p.row}-${col.index}`}
                aria-label={col.name}
                disabled={!editable}
                className={cls}
                value={v === null || v === undefined ? NULL_OPTION : toEditText(v)}
                onChange={(e) =>
                  p.onChange(
                    col,
                    e.target.value === NULL_OPTION
                      ? null
                      : col.family === 'boolean'
                        ? e.target.value === 'true'
                        : e.target.value,
                  )
                }
              >
                {col.def?.nullable !== false && <option value={NULL_OPTION}>NULL</option>}
                {options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            );
          } else {
            field = (
              <div className="flex items-center gap-1">
                <input
                  id={`f-${p.row}-${col.index}`}
                  aria-label={col.name}
                  key={`${p.row}:${JSON.stringify(v)}`}
                  type={col.family === 'date' ? 'date' : col.family === 'time' ? 'time' : 'text'}
                  step={col.family === 'time' ? 1 : undefined}
                  disabled={!editable}
                  defaultValue={toEditText(v)}
                  placeholder={
                    v === null ? nullDisplay : v === undefined ? t('data.defaultValue') : undefined
                  }
                  className={cls}
                  onBlur={(e) => {
                    const text = e.target.value;
                    if (text === toEditText(v)) return;
                    p.onChange(col, fromEditText(text, col));
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
                {col.fk && editable && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('data.lookup')}
                    onClick={() => p.onLookup(col)}
                  >
                    <Link2 />
                  </Button>
                )}
              </div>
            );
          }
          return p.compact ? (
            <div key={col.index}>
              {label}
              {field}
            </div>
          ) : (
            <div key={col.index} className="contents">
              {label}
              {field}
            </div>
          );
        })}
      </div>
    </div>
  );
}
