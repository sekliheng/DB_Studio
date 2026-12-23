import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, LayoutDashboard, Trash2 } from 'lucide-react';
import type { Chart, Dashboard } from '@dbstudio/shared';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { useConnections } from '@/features/connections/api';
import { selectionTarget } from '@/features/navigator/selection';
import { ItemSharing } from '@/features/sharing/ItemSharing';
import { useNavigator } from '@/stores/navigator';
import { useWorkspace } from '@/stores/workspace';
import { openChart, openDashboard } from './actions';
import { useChartMutations, useCharts, useDashboardMutations, useDashboards } from './api';

type Deleting = { kind: 'chart'; item: Chart } | { kind: 'dashboard'; item: Dashboard };

/** Saved dashboards and charts. */
export function ChartsTab() {
  const { t } = useTranslation();
  const charts = useCharts();
  const dashboards = useDashboards();
  const conns = useConnections();
  const chartM = useChartMutations();
  const dashM = useDashboardMutations();
  const closeTab = useWorkspace((s) => s.closeTab);
  const [deleting, setDeleting] = useState<Deleting>();
  const remove = deleting?.kind === 'dashboard' ? dashM.remove : chartM.remove;
  const row = (
    kind: 'chart' | 'dashboard',
    item: Chart | Dashboard,
    info: string,
    open: () => void,
    del: () => void,
  ) => (
    <li key={item.id} className="flex items-center border-b hover:bg-accent/50">
      <button type="button" className="flex-1 px-3 py-1.5 text-left text-sm" onClick={open}>
        {item.name} <span className="ml-2 text-xs text-muted-foreground">{info}</span>
      </button>
      <ItemSharing kind={kind} item={item} />
      {item.mine && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('charts.delete', { name: item.name })}
          onClick={del}
        >
          <Trash2 />
        </Button>
      )}
    </li>
  );
  return (
    <div className="max-w-4xl space-y-6 p-4">
      <ErrorBox error={charts.error ?? dashboards.error ?? dashM.save.error} />
      <section>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t('charts.dashboards')}</h2>
          <Button
            size="sm"
            disabled={dashM.save.isPending}
            onClick={() =>
              dashM.save.mutate(
                {
                  body: {
                    name: t('charts.untitledDashboard'),
                    items: [],
                    filters: [],
                    refreshSeconds: null,
                  },
                },
                { onSuccess: (x) => openDashboard(x.id, x.name) },
              )
            }
          >
            <LayoutDashboard /> {t('charts.newDashboard')}
          </Button>
        </div>
        <ul className="border-t" aria-label={t('charts.dashboards')}>
          {dashboards.data?.map((x) =>
            row(
              'dashboard',
              x,
              t('charts.chartCount', { count: x.items.length }),
              () => openDashboard(x.id, x.name),
              () => setDeleting({ kind: 'dashboard', item: x }),
            ),
          )}
        </ul>
        {dashboards.data?.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">{t('charts.noDashboards')}</p>
        )}
      </section>
      <section>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t('charts.charts')}</h2>
          <Button
            size="sm"
            onClick={() => openChart(selectionTarget(useNavigator.getState().selection))}
          >
            <BarChart3 /> {t('charts.newChart')}
          </Button>
        </div>
        <ul className="border-t" aria-label={t('charts.charts')}>
          {charts.data?.map((c) =>
            row(
              'chart',
              c,
              [
                t(`charts.types.${c.type}`),
                conns.data?.connections.find((x) => x.id === c.connectionId)?.name,
              ]
                .filter(Boolean)
                .join(' · '),
              () => {
                const { id, name, connectionId, database, schema, sql, type, config } = c;
                openChart({ chartId: id, name, connectionId, database, schema, sql, type, config });
              },
              () => setDeleting({ kind: 'chart', item: c }),
            ),
          )}
        </ul>
        {charts.data?.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">{t('charts.noCharts')}</p>
        )}
      </section>
      {deleting && (
        <ConfirmDialog
          title={t('charts.deleteTitle')}
          confirmLabel={t('common.delete')}
          destructive
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setDeleting(undefined)}
          onConfirm={() =>
            remove.mutate(deleting.item.id, {
              onSuccess: () => {
                closeTab(`${deleting.kind}-${deleting.item.id}`);
                setDeleting(undefined);
              },
            })
          }
        >
          <p>{t('charts.deleteConfirm', { name: deleting.item.name })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
