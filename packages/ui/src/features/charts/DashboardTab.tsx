import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GridLayout, useContainerWidth } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import { GripVertical, Pencil, Plus, RefreshCw, Save, Table2, X } from 'lucide-react';
import {
  DASHBOARD_COLS,
  saveDashboardSchema,
  type Chart,
  type Dashboard,
  type DashboardFilter,
  type SaveDashboard,
} from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import { useChartData, useCharts, useDashboardMutations, useDashboards } from './api';
import { ChartView, DataTable } from './ChartView';

const REFRESH = [0, 10, 30, 60, 300, 900];
const ROW_HEIGHT = 40;

/** A grid of charts with shared filters and auto refresh. */
export default function DashboardTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const id = (tab.state as { dashboardId: string }).dashboardId;
  const list = useDashboards();
  const dashboard = list.data?.find((d) => d.id === id);
  if (dashboard) return <DashboardView key={dashboard.id} dashboard={dashboard} tabId={tab.id} />;
  return (
    <div className="p-4 text-sm text-muted-foreground">
      <ErrorBox error={list.error} />
      {t(list.data ? 'charts.gone' : 'common.loading')}
    </div>
  );
}

/** Beside the last chart when there is room, otherwise on a new row. */
function freeSpot(items: SaveDashboard['items']) {
  const size = { w: DASHBOARD_COLS / 2, h: 7 };
  const bottom = items.reduce((n, i) => Math.max(n, i.y + i.h), 0);
  const low = items.filter((i) => i.y + i.h === bottom);
  const x = Math.max(0, ...low.map((i) => i.x + i.w));
  return low.length && x + size.w <= DASHBOARD_COLS
    ? { x, y: Math.min(...low.map((i) => i.y)), ...size }
    : { x: 0, y: bottom, ...size };
}

const toDraft = ({ name, items, filters, refreshSeconds }: Dashboard): SaveDashboard => ({
  name,
  items,
  filters,
  refreshSeconds,
});

function DashboardView({ dashboard, tabId }: { dashboard: Dashboard; tabId: string }) {
  const { t } = useTranslation();
  const updateTab = useWorkspace((s) => s.updateTab);
  const charts = useCharts();
  const { save } = useDashboardMutations();
  const [draft, setDraft] = useState<SaveDashboard>();
  const d = draft ?? toDraft(dashboard);
  // Filter values typed while viewing; applied on Enter or blur, saved only from edit mode.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  const { width, containerRef, mounted } = useContainerWidth();
  const editing = Boolean(draft);
  const valid = saveDashboardSchema.safeParse(d).success;
  const params = Object.fromEntries(
    d.filters.map((f) => [f.name, (applied[f.name] ?? f.value) || null]),
  );
  const setFilter = (i: number, patch: Partial<DashboardFilter>) =>
    setDraft({ ...d, filters: d.filters.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const byId = new Map(charts.data?.map((c) => [c.id, c]));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
        {editing ? (
          <Input
            aria-label={t('charts.name')}
            className="h-7 w-56"
            value={d.name}
            onChange={(e) => setDraft({ ...d, name: e.target.value })}
          />
        ) : (
          <h2 className="text-sm font-semibold">{d.name}</h2>
        )}
        {!editing &&
          d.filters.map((f) => (
            <label key={f.name} className="flex items-center gap-1 text-xs">
              {f.label || f.name}
              <Input
                className="h-7 w-32 text-xs"
                value={typed[f.name] ?? f.value}
                onChange={(e) => setTyped({ ...typed, [f.name]: e.target.value })}
                onBlur={() => setApplied({ ...typed })}
                onKeyDown={(e) => e.key === 'Enter' && setApplied({ ...typed })}
              />
            </label>
          ))}
        <div className="ml-auto flex items-center gap-2">
          {editing ? (
            <>
              <Select
                aria-label={t('charts.addChart')}
                className="h-7 w-44 text-xs"
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  const at = freeSpot(d.items);
                  setDraft({
                    ...d,
                    items: [
                      ...d.items,
                      { id: crypto.randomUUID(), chartId: e.target.value, ...at },
                    ],
                  });
                }}
              >
                <option value="">{t('charts.addChart')}</option>
                {charts.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label={t('charts.refresh')}
                className="h-7 w-40 text-xs"
                value={String(d.refreshSeconds ?? 0)}
                onChange={(e) => setDraft({ ...d, refreshSeconds: Number(e.target.value) || null })}
              >
                {REFRESH.map((s) => (
                  <option key={s} value={s}>
                    {s ? t('charts.refreshEvery', { seconds: s }) : t('charts.refreshOff')}
                  </option>
                ))}
              </Select>
              <Button size="sm" variant="ghost" onClick={() => setDraft(undefined)}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                disabled={!valid || save.isPending}
                onClick={() =>
                  save.mutate(
                    { id: dashboard.id, body: d },
                    {
                      onSuccess: (x) => {
                        updateTab(tabId, { title: x.name });
                        setDraft(undefined);
                        setTyped({});
                        setApplied({});
                      },
                    },
                  )
                }
              >
                <Save /> {t('common.save')}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('common.refresh')}
                onClick={() => setTick(tick + 1)}
              >
                <RefreshCw />
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDraft(toDraft(dashboard))}>
                <Pencil /> {t('charts.edit')}
              </Button>
            </>
          )}
        </div>
      </div>
      {editing && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-panel px-3 py-1.5 text-xs">
          <span title={t('charts.filtersHint')}>{t('charts.filters')}</span>
          {d.filters.map((f, i) => (
            <span key={i} className="flex items-center gap-1 rounded border px-1 py-0.5">
              :
              <Input
                aria-label={t('charts.filterName')}
                placeholder={t('charts.filterName')}
                className="h-6 w-24 text-xs"
                value={f.name}
                onChange={(e) => setFilter(i, { name: e.target.value })}
              />
              <Input
                aria-label={t('charts.filterValue')}
                placeholder={t('charts.filterValue')}
                className="h-6 w-24 text-xs"
                value={f.value}
                onChange={(e) => setFilter(i, { value: e.target.value })}
              />
              <button
                type="button"
                aria-label={t('charts.removeFilter')}
                onClick={() => setDraft({ ...d, filters: d.filters.filter((_, j) => j !== i) })}
              >
                <X className="size-3.5" />
              </button>
            </span>
          ))}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDraft({ ...d, filters: [...d.filters, { name: '', value: '' }] })}
          >
            <Plus /> {t('charts.addFilter')}
          </Button>
        </div>
      )}
      <ErrorBox error={save.error ?? charts.error} />
      <div ref={containerRef} className="min-h-0 flex-1 overflow-auto">
        {!d.items.length && (
          <p className="p-4 text-sm text-muted-foreground">{t('charts.emptyDashboard')}</p>
        )}
        {mounted && (
          <GridLayout
            width={width}
            gridConfig={{ cols: DASHBOARD_COLS, rowHeight: ROW_HEIGHT }}
            dragConfig={{ enabled: editing, handle: '.dash-handle' }}
            resizeConfig={{ enabled: editing }}
            layout={d.items.map(({ id, x, y, w, h }) => ({ i: id, x, y, w, h, minW: 2, minH: 3 }))}
            onLayoutChange={(layout) => {
              if (!draft) return;
              const at = new Map(layout.map((l) => [l.i, l]));
              setDraft({
                ...draft,
                items: draft.items.map((i) => {
                  const l = at.get(i.id);
                  return l ? { ...i, x: l.x, y: l.y, w: l.w, h: l.h } : i;
                }),
              });
            }}
          >
            {d.items.map((i) => (
              <div
                key={i.id}
                data-testid="dashboard-item"
                className="flex flex-col overflow-hidden rounded-md border bg-background"
              >
                <DashboardCard
                  chart={byId.get(i.chartId)}
                  params={params}
                  refreshSeconds={editing ? null : d.refreshSeconds}
                  tick={tick}
                  onRemove={
                    editing
                      ? () => setDraft({ ...d, items: d.items.filter((x) => x.id !== i.id) })
                      : undefined
                  }
                />
              </div>
            ))}
          </GridLayout>
        )}
      </div>
    </div>
  );
}

function DashboardCard({
  chart,
  params,
  refreshSeconds,
  tick,
  onRemove,
}: {
  chart?: Chart;
  params: Record<string, string | null>;
  refreshSeconds: number | null;
  /** Changes when the user asks for fresh data. */
  tick: number;
  onRemove?(): void;
}) {
  const { t } = useTranslation();
  const [table, setTable] = useState(false);
  const data = useChartData(
    chart && {
      connectionId: chart.connectionId,
      database: chart.database,
      schema: chart.schema,
      sql: chart.sql,
      params,
    },
    refreshSeconds && refreshSeconds * 1000,
    tick,
  );
  const name = chart?.name ?? t('charts.missing');
  return (
    <>
      <header
        className={`flex items-center gap-1 border-b px-2 py-1 text-xs font-medium ${onRemove ? 'dash-handle cursor-move' : ''}`}
      >
        {onRemove && <GripVertical className="size-3.5 text-muted-foreground" />}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {onRemove ? (
          <button
            type="button"
            aria-label={t('charts.removeFromDashboard', { name })}
            onClick={onRemove}
          >
            <X className="size-3.5" />
          </button>
        ) : (
          chart &&
          chart.type !== 'table' && (
            <button
              type="button"
              aria-label={t('charts.asTable', { name })}
              aria-pressed={table}
              onClick={() => setTable(!table)}
            >
              <Table2 className="size-3.5" />
            </button>
          )
        )}
      </header>
      <div className="min-h-0 flex-1 p-1">
        <ErrorBox error={data.error} />
        {data.isLoading && (
          <p className="p-2 text-xs text-muted-foreground">{t('common.loading')}</p>
        )}
        {chart &&
          data.data &&
          !data.error &&
          (table ? (
            <DataTable data={data.data} label={name} />
          ) : (
            <ChartView type={chart.type} config={chart.config} data={data.data} label={name} />
          ))}
      </div>
    </>
  );
}
