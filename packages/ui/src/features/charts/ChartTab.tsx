import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, Save } from 'lucide-react';
import {
  CHART_AGGREGATES,
  CHART_TYPES,
  emptyBuilderQuery,
  saveChartSchema,
  type ChartAggregate,
  type ChartConfig,
  type ChartDataRequest,
  type ChartType,
} from '@dbstudio/shared';
import { findParameters, type Dialect } from '@dbstudio/sql-tools';
import { ErrorBox } from '@/components/ErrorBox';
import { SqlEditor } from '@/components/SqlEditor';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useConnections, useObjects } from '@/features/connections/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { builderSql } from '@/features/query/builder/api';
import { toast } from '@/lib/toast';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import type { ChartDraft } from './actions';
import { useChartData, useChartMutations } from './api';
import { ChartView, DataTable } from './ChartView';

/** Series drawn per type: scatter colours must stay apart in any pairing, pie and KPI show one. */
const maxSeries = (type: ChartType) =>
  type === 'scatter' ? 3 : type === 'pie' || type === 'kpi' ? 1 : 8;

/** Chart editor: a SELECT, the columns to draw and a live preview. */
export default function ChartTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const d = tab.state as ChartDraft;
  const updateTab = useWorkspace((s) => s.updateTab);
  const set = (patch: Partial<ChartDraft>) => updateTab(tab.id, { state: patch });
  const setConfig = (patch: Partial<ChartConfig>) => set({ config: { ...d.config, ...patch } });
  const conn = useConnections().data?.connections.find((c) => c.id === d.connectionId);
  const at = { connectionId: d.connectionId, database: d.database, schema: d.schema };
  const ready = useEndpointReady(at);
  const tables = useObjects(
    d.connectionId ?? '',
    { database: d.database, schema: d.schema },
    'table',
    ready,
  );
  const [request, setRequest] = useState<ChartDataRequest | undefined>(
    d.chartId && d.connectionId
      ? { ...at, connectionId: d.connectionId, sql: d.sql, params: {} }
      : undefined,
  );
  const [params, setParams] = useState<Record<string, string>>({});
  const [pickError, setPickError] = useState<unknown>();
  const data = useChartData(request);
  const { save } = useChartMutations();
  const dialect = (conn?.engine ?? 'postgres') as Dialect;
  const names = findParameters(d.sql, dialect).map((p) => p.name);
  const parsed = saveChartSchema.safeParse(d);
  const columns = data.data?.columns.map((c) => c.name) ?? [];
  const limit = maxSeries(d.type);

  const run = (sql = d.sql) => {
    if (!d.connectionId || !sql.trim()) return;
    setRequest({
      ...at,
      connectionId: d.connectionId,
      sql,
      params: Object.fromEntries(names.map((n) => [n, params[n] || null])),
    });
    if (request?.sql === sql) void data.refetch();
  };
  const fromTable = async (name: string) => {
    if (!name || !d.connectionId) return;
    try {
      const sql = await builderSql(d.connectionId, {
        ...emptyBuilderQuery(),
        tables: [{ id: 't', name, database: d.database, schema: d.schema, x: 0, y: 0 }],
      });
      setPickError(undefined);
      set({ sql });
      run(sql);
    } catch (err) {
      setPickError(err);
    }
  };
  const toggleY = (name: string, on: boolean) => {
    const y = d.config.y.filter((c) => c !== name && columns.includes(c));
    setConfig({ y: on ? [...(limit === 1 ? [] : y), name].slice(-limit) : y });
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[24rem_1fr]">
      <aside className="space-y-3 overflow-auto border-r p-3">
        <Field label={t('charts.name')} htmlFor="chart-name">
          <Input id="chart-name" value={d.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <EndpointPicker
          idPrefix="chart"
          value={at}
          onChange={(v) =>
            set({ connectionId: v.connectionId, database: v.database, schema: v.schema })
          }
        />
        {ready && (
          <Field label={t('charts.fromTable')} htmlFor="chart-table">
            <Select id="chart-table" value="" onChange={(e) => void fromTable(e.target.value)}>
              <option value="">{t('charts.chooseTable')}</option>
              {tables.data?.map((o) => (
                <option key={o.name}>{o.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <div className="h-40 overflow-hidden rounded border">
          <SqlEditor
            path={`chart-${tab.id}`}
            value={d.sql}
            dialect={dialect}
            aria-label={t('charts.sql')}
            onChange={(sql) => set({ sql })}
          />
        </div>
        {names.map((n) => (
          <Field key={n} label={`:${n}`} htmlFor={`chart-p-${n}`}>
            <Input
              id={`chart-p-${n}`}
              value={params[n] ?? ''}
              placeholder="NULL"
              onChange={(e) => setParams({ ...params, [n]: e.target.value })}
            />
          </Field>
        ))}
        <Button size="sm" disabled={!d.connectionId || !d.sql.trim()} onClick={() => run()}>
          <Play /> {t('charts.run')}
        </Button>
        <ErrorBox error={pickError} />

        <Field label={t('charts.type')} htmlFor="chart-type">
          <Select
            id="chart-type"
            value={d.type}
            onChange={(e) => {
              const type = e.target.value as ChartType;
              set({ type, config: { ...d.config, y: d.config.y.slice(0, maxSeries(type)) } });
            }}
          >
            {CHART_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`charts.types.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        {d.type !== 'table' && columns.length > 0 && (
          <>
            {d.type !== 'kpi' && (
              <Field label={t('charts.x')} htmlFor="chart-x">
                <Select
                  id="chart-x"
                  value={d.config.x ?? ''}
                  onChange={(e) => setConfig({ x: e.target.value || undefined })}
                >
                  <option value="">{t('charts.rowNumber')}</option>
                  {columns.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
            )}
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <legend className="mb-1 font-medium">{t('charts.values')}</legend>
              {columns.map((c) => (
                <Checkbox
                  key={c}
                  label={c}
                  checked={d.config.y.includes(c)}
                  onChange={(e) => toggleY(c, e.target.checked)}
                />
              ))}
            </fieldset>
            {d.type !== 'scatter' && (
              <Field label={t('charts.aggregate')} htmlFor="chart-agg">
                <Select
                  id="chart-agg"
                  value={d.config.aggregate}
                  onChange={(e) => setConfig({ aggregate: e.target.value as ChartAggregate })}
                >
                  {CHART_AGGREGATES.map((a) => (
                    <option key={a} value={a}>
                      {t(`charts.agg.${a}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {(d.type === 'bar' || d.type === 'area') && (
              <Checkbox
                label={t('charts.stacked')}
                checked={d.config.stacked}
                onChange={(e) => setConfig({ stacked: e.target.checked })}
              />
            )}
            {d.type === 'bar' && (
              <Checkbox
                label={t('charts.horizontal')}
                checked={d.config.horizontal}
                onChange={(e) => setConfig({ horizontal: e.target.checked })}
              />
            )}
          </>
        )}
        <ErrorBox error={save.error} />
        <Button
          disabled={!parsed.success || save.isPending}
          onClick={() =>
            parsed.success &&
            save.mutate(
              { id: d.chartId, body: parsed.data },
              {
                onSuccess: (c) => {
                  updateTab(tab.id, { title: c.name, state: { chartId: c.id } });
                  toast.success(t('charts.saved'));
                },
              },
            )
          }
        >
          <Save /> {t('charts.save')}
        </Button>
      </aside>
      <section className="flex min-h-0 min-w-0 flex-col gap-2 p-3">
        <ErrorBox error={data.error} />
        {data.isLoading && <p className="text-sm text-muted-foreground">{t('common.loading')}</p>}
        {!request && <p className="text-sm text-muted-foreground">{t('charts.hint')}</p>}
        {data.data && (
          <>
            <div className="min-h-0 flex-[2]">
              <ChartView type={d.type} config={d.config} data={data.data} label={d.name} />
            </div>
            {d.type !== 'table' && (
              <div className="min-h-0 flex-1 rounded border">
                <DataTable data={data.data} label={t('charts.data')} />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
