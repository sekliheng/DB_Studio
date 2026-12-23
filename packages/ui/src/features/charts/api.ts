import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Chart,
  ChartData,
  ChartDataRequest,
  Dashboard,
  SaveChart,
  SaveDashboard,
} from '@dbstudio/shared';
import { api } from '@/lib/api';

const CHARTS = ['charts'];
const DASHBOARDS = ['dashboards'];

export function useCharts() {
  return useQuery({
    queryKey: CHARTS,
    queryFn: async () => (await api<{ charts: Chart[] }>('GET', '/charts')).charts,
  });
}

export function useDashboards() {
  return useQuery({
    queryKey: DASHBOARDS,
    queryFn: async () => (await api<{ dashboards: Dashboard[] }>('GET', '/dashboards')).dashboards,
  });
}

export function useChartMutations() {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: CHARTS });
  return {
    save: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: SaveChart }) =>
        (await api<{ chart: Chart }>(id ? 'PUT' : 'POST', id ? `/charts/${id}` : '/charts', body))
          .chart,
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>('DELETE', `/charts/${id}`),
      onSuccess,
    }),
  };
}

export function useDashboardMutations() {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: DASHBOARDS });
  return {
    save: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: SaveDashboard }) =>
        (
          await api<{ dashboard: Dashboard }>(
            id ? 'PUT' : 'POST',
            id ? `/dashboards/${id}` : '/dashboards',
            body,
          )
        ).dashboard,
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>('DELETE', `/dashboards/${id}`),
      onSuccess,
    }),
  };
}

/** Run a chart's SELECT; `refreshMs` repeats it (dashboards). */
export function useChartData(
  req: ChartDataRequest | undefined,
  refreshMs?: number | null,
  /** Part of the key: a new value reads fresh data. */
  tick = 0,
) {
  return useQuery({
    queryKey: ['chart-data', req, tick],
    queryFn: () => api<ChartData>('POST', '/charts/data', req),
    enabled: Boolean(req),
    retry: false,
    staleTime: 60_000,
    // Keep the old picture while filters or a refresh load.
    placeholderData: keepPreviousData,
    refetchInterval: refreshMs ?? false,
  });
}
