import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiSettings, AiSettingsInput, AiStatus } from '@dbstudio/shared';
import { api } from '@/lib/api';

const STATUS_KEY = ['ai', 'status'];
const SETTINGS_KEY = ['ai', 'settings'];

export const useAiStatus = () =>
  useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api<AiStatus>('GET', '/ai'),
    staleTime: 60_000,
  });

export const useAiSettings = () =>
  useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: async () => (await api<{ ai: AiSettings | null }>('GET', '/admin/ai')).ai,
  });

export function useSaveAiSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ai: AiSettingsInput | null) =>
      (await api<{ ai: AiSettings | null }>('PUT', '/admin/ai', { ai })).ai,
    onSuccess: (ai) => {
      qc.setQueryData(SETTINGS_KEY, ai);
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
}
