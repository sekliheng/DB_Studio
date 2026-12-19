import { useTranslation } from 'react-i18next';
import { GENERATOR_KINDS, type ColumnGenerator, type GeneratePlanTable } from '@dbstudio/shared';
import { Checkbox } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ColumnOptions } from './ColumnOptions';

export interface TableConfig {
  rows: number;
  empty: boolean;
  columns: Record<string, ColumnGenerator>;
}

/** Rows to make and one generator per column of a table. */
export function TableEditor({
  plan,
  config,
  onChange,
  tables,
}: {
  plan: GeneratePlanTable;
  config: TableConfig;
  onChange(c: TableConfig): void;
  tables: string[];
}) {
  const { t } = useTranslation();
  const setCol = (name: string, patch: Partial<ColumnGenerator>) =>
    onChange({
      ...config,
      columns: { ...config.columns, [name]: { ...config.columns[name]!, ...patch } },
    });
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-center gap-4 text-xs">
        <label className="flex items-center gap-1">
          {t('generate.rows')}
          <Input
            type="number"
            min={1}
            aria-label={t('generate.rowsFor', { table: plan.table })}
            className="h-7 w-28 text-xs"
            value={config.rows}
            onChange={(e) =>
              onChange({ ...config, rows: Math.max(1, Number(e.target.value) || 1) })
            }
          />
        </label>
        <Checkbox
          label={t('generate.emptyFirst')}
          checked={config.empty}
          onChange={(e) => onChange({ ...config, empty: e.target.checked })}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border">
        <table
          className="w-full text-xs"
          aria-label={t('generate.columnsOf', { table: plan.table })}
        >
          <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
            <tr>
              <th className="px-2 py-1 font-normal">{t('generate.column')}</th>
              <th className="px-2 py-1 font-normal">{t('generate.type')}</th>
              <th className="px-2 py-1 font-normal">{t('generate.generator')}</th>
              <th className="px-2 py-1 font-normal">{t('generate.options')}</th>
              <th className="px-2 py-1 font-normal">{t('generate.nulls')}</th>
              <th className="px-2 py-1 font-normal">{t('generate.unique')}</th>
            </tr>
          </thead>
          <tbody>
            {plan.columns.map((c) => {
              const gen = config.columns[c.name]!;
              return (
                <tr key={c.name} className="border-t align-middle" data-testid="generator-row">
                  <td className="px-2 py-1 font-mono">
                    {c.name}
                    {c.note && (
                      <span className="ml-1 text-[10px] text-muted-foreground">
                        {t(`generate.note.${c.note}`)}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1 text-muted-foreground">{c.dataType}</td>
                  <td className="px-2 py-1">
                    <select
                      aria-label={t('generate.generatorFor', { column: c.name })}
                      className="h-6 rounded border bg-background px-1 text-xs"
                      value={gen.kind}
                      onChange={(e) =>
                        setCol(c.name, { kind: e.target.value as ColumnGenerator['kind'] })
                      }
                    >
                      {GENERATOR_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`generate.kind.${k}`)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ColumnOptions gen={gen} set={(p) => setCol(c.name, p)} tables={tables} />
                    </div>
                  </td>
                  <td className="px-2 py-1">
                    {c.nullable && !['skip', 'null'].includes(gen.kind) && (
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        aria-label={t('generate.nullsFor', { column: c.name })}
                        className="h-6 w-16 text-xs"
                        value={Math.round((gen.nullRate ?? 0) * 100)}
                        onChange={(e) =>
                          setCol(c.name, {
                            nullRate: Math.min(100, Math.max(0, Number(e.target.value) || 0)) / 100,
                          })
                        }
                      />
                    )}
                  </td>
                  <td className="px-2 py-1 text-center">
                    {!['skip', 'null', 'fixed', 'reference'].includes(gen.kind) && (
                      <input
                        type="checkbox"
                        aria-label={t('generate.uniqueFor', { column: c.name })}
                        checked={Boolean(gen.unique)}
                        onChange={(e) => setCol(c.name, { unique: e.target.checked })}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
