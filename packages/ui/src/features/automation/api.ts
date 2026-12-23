import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Automation,
  JobSummary,
  SaveAutomationInput,
  SmtpSettings,
  SmtpSettingsInput,
} from '@dbstudio/shared';
import { api } from '@/lib/api';

export const automationKeys = {
  all: ['automations'] as const,
  runs: (id: string) => ['automations', id, 'runs'] as const,
};

export function useAutomations() {
  return useQuery({
    queryKey: automationKeys.all,
    queryFn: async () =>
      (await api<{ automations: Automation[] }>('GET', '/automations')).automations,
    // Next/last run times move on their own.
    refetchInterval: 30_000,
  });
}

export function useAutomationRuns(id: string | undefined) {
  return useQuery({
    queryKey: automationKeys.runs(id ?? ''),
    queryFn: async () => (await api<{ jobs: JobSummary[] }>('GET', `/automations/${id}/runs`)).jobs,
    enabled: Boolean(id),
  });
}

export function useSaveAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, body }: { id?: string; body: SaveAutomationInput }) =>
      (
        await api<{ automation: Automation }>(
          id ? 'PUT' : 'POST',
          id ? `/automations/${id}` : '/automations',
          body,
        )
      ).automation,
    onSuccess: () => void qc.invalidateQueries({ queryKey: automationKeys.all }),
  });
}

export function useAutomationActions() {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: automationKeys.all });
  return {
    remove: useMutation({
      mutationFn: (id: string) => api<void>('DELETE', `/automations/${id}`),
      onSuccess: refresh,
    }),
    run: useMutation({
      mutationFn: async (id: string) =>
        (await api<{ job: JobSummary }>('POST', `/automations/${id}/run`)).job,
      onSuccess: (_j, id) => {
        refresh();
        void qc.invalidateQueries({ queryKey: automationKeys.runs(id) });
      },
    }),
  };
}

export function useCronPreview(cron: string, timezone: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['cron-preview', cron, timezone],
    queryFn: async () =>
      (await api<{ runs: string[] }>('POST', '/automations/cron', { cron, timezone })).runs,
    enabled: enabled && cron.trim().split(/\s+/).length === 5,
    retry: false,
  });
}

export function useSmtp() {
  return useQuery({
    queryKey: ['admin', 'smtp'],
    queryFn: async () => (await api<{ smtp: SmtpSettings | null }>('GET', '/admin/smtp')).smtp,
  });
}

export function useSmtpActions() {
  const qc = useQueryClient();
  return {
    save: useMutation({
      mutationFn: (smtp: SmtpSettingsInput | null) => api('PUT', '/admin/smtp', { smtp }),
      onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'smtp'] }),
    }),
    test: useMutation({
      mutationFn: (to: string) => api('POST', '/admin/smtp/test', { to }),
    }),
  };
}
