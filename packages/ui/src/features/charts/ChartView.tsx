import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChartConfig, ChartData, ChartType } from '@dbstudio/shared';
import { EChart } from '@/components/EChart';
import { kpiValue, toOption } from './chart-data';

const TABLE_ROWS = 500;

/** The result as a plain table: the `table` chart type, and the table view of any other. */
export function DataTable({ data, label }: { data: ChartData; label: string }) {
  const { t } = useTranslation();
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-xs" aria-label={label}>
        <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
          <tr>
            {data.columns.map((c, i) => (
              <th
                key={i}
                className={`whitespace-nowrap px-2 py-1 font-normal ${c.family === 'number' ? 'text-right' : ''}`}
              >
                {c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.slice(0, TABLE_ROWS).map((r, i) => (
            <tr key={i} className="border-t">
              {r.map((v, j) => (
                <td
                  key={j}
                  className={`max-w-64 truncate whitespace-nowrap px-2 py-0.5 ${
                    data.columns[j]?.family === 'number' ? 'text-right tabular-nums' : ''
                  }`}
                >
                  {v === null ? (
                    <span className="text-muted-foreground">NULL</span>
                  ) : typeof v === 'object' ? (
                    JSON.stringify(v)
                  ) : (
                    String(v)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {data.rows.length > TABLE_ROWS && (
        <p className="p-2 text-xs text-muted-foreground">
          {t('charts.firstRows', { count: TABLE_ROWS })}
        </p>
      )}
    </div>
  );
}

/** Draws one chart from its data. */
export function ChartView({
  type,
  config,
  data,
  label,
}: {
  type: ChartType;
  config: ChartConfig;
  data: ChartData;
  label: string;
}) {
  const { t } = useTranslation();
  const other = t('charts.other');
  const option = useMemo(
    () => (type === 'table' || type === 'kpi' ? undefined : toOption(type, data, config, other)),
    [type, config, data, other],
  );
  const note = data.truncated && (
    <p className="px-2 text-[11px] text-amber-700 dark:text-amber-300">
      {t('charts.truncated', { count: data.rows.length })}
    </p>
  );
  if (type !== 'table' && !config.y.length)
    return <p className="p-3 text-sm text-muted-foreground">{t('charts.pickColumns')}</p>;
  if (!data.rows.length)
    return <p className="p-3 text-sm text-muted-foreground">{t('charts.noRows')}</p>;
  if (type === 'table') return <DataTable data={data} label={label} />;
  if (type === 'kpi') {
    const v = kpiValue(data, config);
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1">
        <span className="text-4xl font-semibold" data-testid="kpi-value">
          {v === null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </span>
        <span className="text-xs text-muted-foreground">{config.y[0]}</span>
        {note}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      {note}
      <EChart option={option!} label={label} className="flex-1" />
    </div>
  );
}
