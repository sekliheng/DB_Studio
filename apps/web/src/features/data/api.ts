import { useQuery } from '@tanstack/react-query';
import type {
  ApplyChangesRequest,
  ApplyChangesResult,
  DataPage,
  DataQuery,
  FilterNode,
  TableTarget,
} from '@dbstudio/shared';
import { api } from '@/lib/api';

export const dataKeys = {
  page: (connectionId: string, q: unknown) => ['data', connectionId, 'page', q] as const,
  count: (connectionId: string, q: unknown) => ['data', connectionId, 'count', q] as const,
};

export function fetchPage(connectionId: string, q: DataQuery & { sessionKey?: string }) {
  return api<DataPage>('POST', `/connections/${connectionId}/data/page`, q);
}

export function useDataPage(
  connectionId: string,
  q: DataQuery & { sessionKey?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: dataKeys.page(connectionId, q),
    queryFn: () => fetchPage(connectionId, q),
    enabled,
    // Paging keeps the previous page on screen until the next one arrives.
    placeholderData: (prev) => prev,
    staleTime: Infinity,
    retry: false,
  });
}

export function fetchCount(
  connectionId: string,
  q: { table: TableTarget; filter?: FilterNode; where?: string; sessionKey?: string },
) {
  return api<{ count: number }>('POST', `/connections/${connectionId}/data/count`, q);
}

export function applyChanges(connectionId: string, body: ApplyChangesRequest) {
  return api<ApplyChangesResult>('POST', `/connections/${connectionId}/data/changes`, body);
}
