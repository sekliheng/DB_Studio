import type { ChartConfig, ChartType } from '@dbstudio/shared';
import i18n from '@/i18n';
import { useWorkspace } from '@/stores/workspace';

/** A chart being edited; kept in the tab, so unsaved work survives a reload. */
export interface ChartDraft {
  chartId?: string;
  name: string;
  connectionId?: string;
  database?: string;
  schema?: string;
  sql: string;
  type: ChartType;
  config: ChartConfig;
  [key: string]: unknown;
}

export const EMPTY_CONFIG: ChartConfig = {
  y: [],
  aggregate: 'none',
  stacked: false,
  horizontal: false,
};

/** Open the chart list (charts and dashboards). */
export function openChartsTab(): void {
  useWorkspace
    .getState()
    .openTab({ kind: 'charts', title: 'charts.tabTitle', translate: true }, { singleton: true });
}

/** Open a saved chart, or a new one for the given connection and SQL. */
export function openChart(init: Partial<ChartDraft>): void {
  const name = init.name ?? i18n.t('charts.untitled');
  useWorkspace.getState().openTab({
    ...(init.chartId ? { id: `chart-${init.chartId}` } : {}),
    kind: 'chart',
    title: name,
    state: { sql: '', type: 'bar', config: EMPTY_CONFIG, ...init, name },
  });
}

export function openDashboard(id: string, name: string): void {
  useWorkspace
    .getState()
    .openTab({ id: `dashboard-${id}`, kind: 'dashboard', title: name, state: { dashboardId: id } });
}
