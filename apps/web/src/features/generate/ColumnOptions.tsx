import { useTranslation } from 'react-i18next';
import type { ColumnGenerator } from '@dbstudio/shared';
import { Input } from '@/components/ui/input';

type Set = (patch: Partial<ColumnGenerator>) => void;

function Num({
  label,
  value,
  onChange,
  step,
}: {
  label: string;
  value?: number;
  onChange(v: number | undefined): void;
  step?: string;
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-muted-foreground">{label}</span>
      <Input
        type="number"
        step={step ?? 'any'}
        aria-label={label}
        className="h-6 w-24 text-xs"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
      />
    </label>
  );
}

function Text({
  label,
  value,
  onChange,
  wide,
  placeholder,
}: {
  label: string;
  value?: string;
  onChange(v: string): void;
  wide?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-muted-foreground">{label}</span>
      <Input
        aria-label={label}
        placeholder={placeholder}
        className={wide ? 'h-6 w-64 text-xs' : 'h-6 w-32 text-xs'}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** The options a generator kind takes (range, dates, list values, pattern, reference). */
export function ColumnOptions({
  gen,
  set,
  tables,
}: {
  gen: ColumnGenerator;
  set: Set;
  /** Table names of the database, for references. */
  tables: string[];
}) {
  const { t } = useTranslation();
  const o = (k: string) => t(`generate.opt.${k}`);
  switch (gen.kind) {
    case 'fixed':
      return (
        <Text label={o('value')} value={gen.value} onChange={(value) => set({ value })} wide />
      );
    case 'sequence':
      return (
        <>
          <Num label={o('start')} value={gen.start} onChange={(start) => set({ start })} />
          <Num label={o('step')} value={gen.step} onChange={(step) => set({ step })} />
        </>
      );
    case 'integer':
    case 'decimal':
      return (
        <>
          <Num label={o('min')} value={gen.min} onChange={(min) => set({ min })} />
          <Num label={o('max')} value={gen.max} onChange={(max) => set({ max })} />
          {gen.kind === 'decimal' && (
            <Num
              label={o('decimals')}
              step="1"
              value={gen.decimals}
              onChange={(decimals) => set({ decimals })}
            />
          )}
        </>
      );
    case 'date':
    case 'datetime':
    case 'time':
      return (
        <>
          <Text
            label={o('from')}
            value={gen.from}
            onChange={(from) => set({ from })}
            placeholder="2020-01-01"
          />
          <Text
            label={o('to')}
            value={gen.to}
            onChange={(to) => set({ to })}
            placeholder={t('generate.opt.today')}
          />
        </>
      );
    case 'words':
    case 'sentence':
    case 'paragraph':
      return (
        <Num label={o('count')} step="1" value={gen.count} onChange={(count) => set({ count })} />
      );
    case 'regex':
      return (
        <Text
          label={o('pattern')}
          value={gen.pattern}
          onChange={(pattern) => set({ pattern })}
          wide
        />
      );
    case 'list':
      return (
        <Text
          label={o('values')}
          wide
          placeholder={t('generate.opt.valuesHint')}
          value={(gen.values ?? []).join(', ')}
          onChange={(v) =>
            set({
              values: v
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
              weights: undefined,
            })
          }
        />
      );
    case 'reference':
      return (
        <>
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">{o('refTable')}</span>
            <select
              aria-label={o('refTable')}
              className="h-6 rounded border bg-background px-1 text-xs"
              value={gen.refTable ?? ''}
              onChange={(e) => set({ refTable: e.target.value })}
            >
              <option value="" />
              {[...new Set([...(gen.refTable ? [gen.refTable] : []), ...tables])].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <Text
            label={o('refColumn')}
            value={gen.refColumn}
            onChange={(refColumn) => set({ refColumn })}
          />
        </>
      );
    default:
      return null;
  }
}
