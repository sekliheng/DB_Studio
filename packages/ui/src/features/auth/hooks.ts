import { useQuery } from '@tanstack/react-query';
import type { MeResponse } from '@treedb/shared';
import { api, ApiRequestError } from '@/lib/api';

export const authKeys = { me: ['auth', 'me'] as const };

export function useMe() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async () => {
      try {
        return (await api<MeResponse>('GET', '/auth/me')).user;
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}
