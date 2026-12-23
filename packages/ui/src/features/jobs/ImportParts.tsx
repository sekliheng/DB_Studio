import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import {
  ENCODINGS,
  type ColumnDef,
  type ImportFormat,
  type ImportFormatOptions,
  type ImportInspectResult,
} from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';

/** Format options of the file (delimiter, header row, sheet, JSON path, fixed widths…). */
export function FormatOptions({
  format,
  value,
  onChange,
  sheets,
}: {
  format: ImportFormat;
  value: ImportFormatOptions;
  onChange(v: ImportFormatOptions): void;
  sheets?: string[];
}) {
  const { t } = useTranslation();
  const set = <K extends keyof ImportFormatOptions>(k: K, v: ImportFormatOptions[K]) =>
    onChange({ ...value, [k]: v });
  const textFile = format === 'csv' || format === 'tsv' || format === 'fixed';
  const rows = format === 'csv' || format === 'tsv' || format === 'xlsx';
  const fixed = value.fixedFields ?? [];
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-2">
      {(textFile || format === 'json' || format === 'xml' || format === 'sql') && (
        <Field label={t('jobs.opt.encoding')} htmlFor="imp-enc">
          <Select
            id="imp-enc"
            value={value.encoding}
            onChange={(e) => set('encoding', e.target.value as ImportFormatOptions['encoding'])}
          >
            {ENCODINGS.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {format === 'csv' && (
        <Field label={t('jobs.opt.delimiter')} htmlFor="imp-delim">
          <Select
            id="imp-delim"
            value={value.delimiter}
            onChange={(e) => set('delimiter', e.target.value)}
          >
            {[',', ';', '|', '\t'].map((d) => (
              <option key={d} value={d}>
                {d === '\t' ? 'Tab' : d}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {(format === 'csv' || format === 'tsv') && (
        <Field label={t('jobs.opt.quote')} htmlFor="imp-quote">
          <Select id="imp-quote" value={value.quote} onChange={(e) => set('quote', e.target.value)}>
            <option value={'"'}>"</option>
            <option value="'">'</option>
            <option value="">{t('jobs.opt.none')}</option>
          </Select>
        </Field>
      )}
      {format === 'xlsx' && (
        <Field label={t('jobs.opt.sheet')} htmlFor="imp-sheet">
          <Select
            id="imp-sheet"
            value={value.sheet ?? ''}
            onChange={(e) => set('sheet', e.target.value || undefined)}
          >
            {(sheets ?? []).map((s, i) => (
              <option key={s} value={i === 0 ? '' : s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {(rows || format === 'fixed') && (
        <>
          <Field
            label={t('jobs.opt.headerRow')}
            htmlFor="imp-header"
            hint={t('jobs.opt.headerRowHint')}
          >
            <Input
              id="imp-header"
              type="number"
              min={0}
              value={value.headerRow}
              onChange={(e) => set('headerRow', Math.max(0, Number(e.target.value) || 0))}
            />
          </Field>
          <Field label={t('jobs.opt.firstDataRow')} htmlFor="imp-first">
            <Input
              id="imp-first"
              type="number"
              min={1}
              value={value.firstDataRow ?? value.headerRow + 1}
              onChange={(e) => set('firstDataRow', Math.max(1, Number(e.target.value) || 1))}
            />
          </Field>
        </>
      )}
      {format === 'json' && (
        <Field label={t('jobs.opt.jsonPath')} htmlFor="imp-jpath" hint={t('jobs.opt.jsonPathHint')}>
          <Input
            id="imp-jpath"
            value={value.jsonPath ?? ''}
            onChange={(e) => set('jsonPath', e.target.value)}
          />
        </Field>
      )}
      {format === 'xml' && (
        <Field
          label={t('jobs.opt.xmlRowTag')}
          htmlFor="imp-xrow"
          hint={t('jobs.opt.xmlRowTagHint')}
        >
          <Input
            id="imp-xrow"
            value={value.xmlRow ?? ''}
            onChange={(e) => set('xmlRow', e.target.value)}
          />
        </Field>
      )}
      {format !== 'sql' && (
        <>
          <Field label={t('jobs.opt.dateOrder')} htmlFor="imp-dates">
            <Select
              id="imp-dates"
              value={value.dateOrder}
              onChange={(e) => set('dateOrder', e.target.value as ImportFormatOptions['dateOrder'])}
            >
              <option value="YMD">2025-12-31</option>
              <option value="DMY">31/12/2025</option>
              <option value="MDY">12/31/2025</option>
            </Select>
          </Field>
          <div className="col-span-2 flex flex-wrap gap-4 pt-1">
            <Checkbox
              label={t('jobs.opt.trim')}
              checked={value.trim}
              onChange={(e) => set('trim', e.target.checked)}
            />
            <Checkbox
              label={t('jobs.opt.emptyAsNull')}
              checked={value.emptyAsNull}
              onChange={(e) => set('emptyAsNull', e.target.checked)}
            />
            <Checkbox
              label={t('jobs.opt.decimalComma')}
              checked={value.decimalComma}
              onChange={(e) => set('decimalComma', e.target.checked)}
            />
          </div>
        </>
      )}
      {format === 'fixed' && (
        <div className="col-span-2 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">{t('jobs.opt.fixedFields')}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const last = fixed.at(-1);
                set('fixedFields', [
                  ...fixed,
                  {
                    name: `col${fixed.length + 1}`,
                    start: last ? last.start + last.length : 1,
                    length: 10,
                  },
                ]);
              }}
            >
              <Plus /> {t('jobs.opt.addField')}
            </Button>
          </div>
          {fixed.map((f, i) => {
            const upd = (patch: Partial<typeof f>) =>
              set(
                'fixedFields',
                fixed.map((x, j) => (j === i ? { ...x, ...patch } : x)),
              );
            return (
              <div key={i} className="flex items-center gap-2">
                <Input
                  aria-label={t('jobs.opt.fieldName')}
                  value={f.name}
                  onChange={(e) => upd({ name: e.target.value })}
                  className="h-7"
                />
                <Input
                  aria-label={t('jobs.opt.fieldStart')}
                  type="number"
                  min={1}
                  value={f.start}
                  onChange={(e) => upd({ start: Math.max(1, Number(e.target.value) || 1) })}
                  className="h-7 w-24"
                />
                <Input
                  aria-label={t('jobs.opt.fieldLength')}
                  type="number"
                  min={1}
                  value={f.length}
                  onChange={(e) => upd({ length: Math.max(1, Number(e.target.value) || 1) })}
                  className="h-7 w-24"
                />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('common.delete')}
                  onClick={() =>
                    set(
                      'fixedFields',
                      fixed.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The first rows of the file as read with the current options. */
export function SampleTable({ inspect }: { inspect?: ImportInspectResult }) {
  const { t } = useTranslation();
  if (!inspect?.fields.length) return null;
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-md border" data-testid="import-sample">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-panel text-left">
          <tr>
            {inspect.fields.map((f) => (
              <th key={f.name} className="whitespace-nowrap px-2 py-1 font-medium">
                {f.name}
                <span className="ml-1 font-normal text-muted-foreground">
                  {t(`jobs.detected.${f.detected}`)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {inspect.rows.map((r, i) => (
            <tr key={i} className="border-t">
              {r.map((v, j) => (
                <td key={j} className="max-w-48 truncate whitespace-nowrap px-2 py-0.5 font-mono">
                  {v === null ? <span className="italic text-muted-foreground">NULL</span> : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface MappingRow {
  source: string;
  /** Target column ('' = skip). */
  target: string;
}

/** Field → existing column mapping. */
export function MappingTable({
  rows,
  columns,
  onChange,
}: {
  rows: MappingRow[];
  columns: string[];
  onChange(rows: MappingRow[]): void;
}) {
  const { t } = useTranslation();
  return (
    <table className="w-full text-xs" aria-label={t('jobs.mapping')}>
      <thead className="text-left text-muted-foreground">
        <tr>
          <th className="px-2 py-1 font-normal">{t('jobs.sourceField')}</th>
          <th className="px-2 py-1 font-normal">{t('jobs.targetColumn')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.source} className="border-t">
            <td className="px-2 py-1 font-mono">{r.source}</td>
            <td className="px-2 py-1">
              <Select
                aria-label={t('jobs.targetFor', { field: r.source })}
                value={r.target}
                className="h-7 text-xs"
                onChange={(e) =>
                  onChange(rows.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))
                }
              >
                <option value="">{t('jobs.skipField')}</option>
                {columns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface NewColumn extends ColumnDef {
  source: string;
  include: boolean;
  pk: boolean;
}

/** Column definitions for a new table, one per file field. */
export function NewTableColumns({
  columns,
  dataTypes,
  onChange,
}: {
  columns: NewColumn[];
  dataTypes: string[];
  onChange(c: NewColumn[]): void;
}) {
  const { t } = useTranslation();
  const upd = (i: number, patch: Partial<NewColumn>) =>
    onChange(columns.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <>
      <table className="w-full text-xs" aria-label={t('jobs.newColumns')}>
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="px-1 py-1 font-normal">{t('jobs.include')}</th>
            <th className="px-1 py-1 font-normal">{t('jobs.sourceField')}</th>
            <th className="px-1 py-1 font-normal">{t('designer.field.name')}</th>
            <th className="px-1 py-1 font-normal">{t('designer.field.type')}</th>
            <th className="px-1 py-1 font-normal">{t('designer.field.length')}</th>
            <th className="px-1 py-1 font-normal">{t('designer.field.scale')}</th>
            <th className="px-1 py-1 font-normal">{t('designer.field.notNull')}</th>
            <th className="px-1 py-1 font-normal">{t('jobs.primaryKey')}</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((c, i) => (
            <tr key={c.source} className="border-t">
              <td className="px-1 py-0.5">
                <input
                  type="checkbox"
                  aria-label={t('jobs.includeField', { field: c.source })}
                  checked={c.include}
                  onChange={(e) => upd(i, { include: e.target.checked })}
                />
              </td>
              <td className="px-1 py-0.5 font-mono">{c.source}</td>
              <td className="px-1 py-0.5">
                <Input
                  aria-label={t('jobs.columnNameFor', { field: c.source })}
                  className="h-7 text-xs"
                  value={c.name}
                  onChange={(e) => upd(i, { name: e.target.value })}
                />
              </td>
              <td className="px-1 py-0.5">
                <Input
                  aria-label={t('jobs.columnTypeFor', { field: c.source })}
                  className="h-7 w-36 font-mono text-xs"
                  list="import-types"
                  value={c.dataType}
                  onChange={(e) => upd(i, { dataType: e.target.value })}
                />
              </td>
              <td className="px-1 py-0.5">
                <Input
                  aria-label={t('designer.field.length')}
                  className="h-7 w-20 text-xs"
                  type="number"
                  value={c.length ?? c.precision ?? ''}
                  onChange={(e) => {
                    const n = e.target.value === '' ? undefined : Number(e.target.value);
                    upd(i, c.precision !== undefined ? { precision: n } : { length: n });
                  }}
                />
              </td>
              <td className="px-1 py-0.5">
                <Input
                  aria-label={t('designer.field.scale')}
                  className="h-7 w-16 text-xs"
                  type="number"
                  value={c.scale ?? ''}
                  onChange={(e) =>
                    upd(i, { scale: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                />
              </td>
              <td className="px-1 py-0.5">
                <input
                  type="checkbox"
                  aria-label={t('designer.field.notNull')}
                  checked={!c.nullable}
                  onChange={(e) => upd(i, { nullable: !e.target.checked })}
                />
              </td>
              <td className="px-1 py-0.5">
                <input
                  type="checkbox"
                  aria-label={t('jobs.primaryKey')}
                  checked={c.pk}
                  onChange={(e) =>
                    upd(i, {
                      pk: e.target.checked,
                      nullable: e.target.checked ? false : c.nullable,
                    })
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="import-types">
        {dataTypes.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
    </>
  );
}
