import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface RowColumn<T> {
  key: string;
  header: string;
  /** CSS width (e.g. '8rem'); omitted columns share the rest. */
  width?: string;
  render(row: T, update: (patch: Partial<T>) => void, index: number): ReactNode;
}

/**
 * Editable list of rows (fields, indexes, foreign keys, parameters…) with add / remove /
 * reorder. Plain inputs in a table: the designer lists are short, so no virtualization.
 */
export function RowsEditor<T>({
  label,
  rows,
  columns,
  onChange,
  newRow,
  selected,
  onSelect,
  reorder = true,
  readOnly,
  footer,
}: {
  label: string;
  rows: T[];
  columns: RowColumn<T>[];
  onChange(rows: T[]): void;
  newRow?: () => T;
  selected?: number;
  onSelect?(index: number): void;
  reorder?: boolean;
  readOnly?: boolean;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const sel = selected ?? -1;
  const update = (i: number, patch: Partial<T>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (d: -1 | 1) => {
    const j = sel + d;
    if (sel < 0 || j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[sel], next[j]] = [next[j]!, next[sel]!];
    onChange(next);
    onSelect?.(j);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!readOnly && (
        <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1">
          {newRow && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onChange([...rows, newRow()]);
                onSelect?.(rows.length);
              }}
            >
              <Plus /> {t('designer.addRow')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={sel < 0}
            onClick={() => {
              onChange(rows.filter((_, i) => i !== sel));
              onSelect?.(Math.min(sel, rows.length - 2));
            }}
          >
            <Trash2 /> {t('designer.removeRow')}
          </Button>
          {reorder && (
            <>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('designer.moveUp')}
                disabled={sel <= 0}
                onClick={() => move(-1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('designer.moveDown')}
                disabled={sel < 0 || sel >= rows.length - 1}
                onClick={() => move(1)}
              >
                <ArrowDown />
              </Button>
            </>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-xs" aria-label={label}>
          <thead className="sticky top-0 z-10 bg-panel">
            <tr>
              <th className="w-6 border-b" />
              {columns.map((c) => (
                <th
                  key={c.key}
                  style={{ width: c.width }}
                  className="border-b px-1.5 py-1 text-left font-medium text-muted-foreground"
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={i}
                aria-selected={i === sel}
                onFocusCapture={() => onSelect?.(i)}
                onClick={() => onSelect?.(i)}
                className={cn('border-b', i === sel && 'bg-accent/60')}
              >
                <td className="text-center text-[10px] text-muted-foreground">{i + 1}</td>
                {columns.map((c) => (
                  <td key={c.key} className="px-1 py-0.5 align-middle">
                    {c.render(row, (p) => update(i, p), i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="p-4 text-center text-xs text-muted-foreground">{t('designer.noRows')}</p>
        )}
      </div>
      {footer}
    </div>
  );
}

/* ---- compact cell inputs ---- */

const cellInput =
  'h-6 w-full min-w-0 rounded border border-transparent bg-transparent px-1 text-xs outline-none hover:border-border focus:border-ring focus:bg-background disabled:opacity-50';

export function CellText({
  value,
  onChange,
  label,
  placeholder,
  list,
  mono,
  disabled,
}: {
  value: string | undefined;
  onChange(v: string): void;
  label: string;
  placeholder?: string;
  list?: string;
  mono?: boolean;
  disabled?: boolean;
}) {
  return (
    <input
      aria-label={label}
      className={cn(cellInput, mono && 'font-mono')}
      value={value ?? ''}
      placeholder={placeholder}
      list={list}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function CellNumber({
  value,
  onChange,
  label,
  disabled,
}: {
  value: number | undefined;
  onChange(v: number | undefined): void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <input
      aria-label={label}
      type="number"
      className={cellInput}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
    />
  );
}

export function CellCheck({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean | undefined;
  onChange(v: boolean): void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex justify-center">
      <input
        type="checkbox"
        aria-label={label}
        className="size-3.5 accent-primary"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </div>
  );
}

export function CellSelect<V extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: V | undefined;
  options: readonly (V | { value: V; label: string })[];
  onChange(v: V): void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={label}
      className={cn(cellInput, 'pr-0')}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as V)}
    >
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        return (
          <option key={v} value={v}>
            {typeof o === 'string' ? o : o.label}
          </option>
        );
      })}
    </select>
  );
}

/** Column picker for indexes / keys: a comma-separated list with a datalist of names. */
export function CellColumns({
  value,
  onChange,
  label,
  columns,
}: {
  value: string[];
  onChange(v: string[]): void;
  label: string;
  columns: string[];
}) {
  return (
    <input
      aria-label={label}
      className={cn(cellInput, 'font-mono')}
      value={value.join(', ')}
      title={columns.join(', ')}
      onChange={(e) =>
        onChange(
          e.target.value
            .split(',')
            .map((s) => s.trim())
            .filter((s, i, a) => s || i === a.length - 1),
        )
      }
      onBlur={(e) =>
        onChange(
          e.target.value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        )
      }
    />
  );
}
