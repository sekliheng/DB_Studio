import { useMutation, useQuery } from '@tanstack/react-query';
import type { ProcessInfo, ServerStatus, ServerVariable } from '@dbstudio/shared';
import { api } from '@/lib/api';

const base = (id: string) => `/connections/${id}/monitor`;

export function useProcesses(connectionId: string, refreshMs: number | false) {
  return useQuery({
    queryKey: ['monitor', connectionId, 'processes'],
    queryFn: () => api<{ processes: ProcessInfo[] }>('GET', `${base(connectionId)}/processes`),
    refetchInterval: refreshMs,
    select: (d) => d.processes,
  });
}

export function useVariables(connectionId: string) {
  return useQuery({
    queryKey: ['monitor', connectionId, 'variables'],
    queryFn: () => api<{ variables: ServerVariable[] }>('GET', `${base(connectionId)}/variables`),
    select: (d) => d.variables,
  });
}

export const fetchStatus = (connectionId: string) =>
  api<ServerStatus>('GET', `${base(connectionId)}/status`);

export interface ChangeResult {
  statements: string[];
  executed: boolean;
}

/** Preview (execute false) or run a kill / variable change. */
export function useMonitorChange(connectionId: string, what: 'kill' | 'variables') {
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<ChangeResult>('POST', `${base(connectionId)}/${what}`, body),
  });
}
