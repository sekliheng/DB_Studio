import { useQuery } from '@tanstack/react-query';
import type { GeneratePlan, GeneratePreview, GenerateSpec } from '@dbstudio/shared';
import { api } from '@/lib/api';

export function useGeneratePlan(
  connectionId: string | undefined,
  at: { database?: string; schema?: string },
  tables: string[],
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['generate-plan', connectionId, at.database, at.schema, [...tables].sort()],
    queryFn: () =>
      api<GeneratePlan>('POST', `/connections/${connectionId}/generate/plan`, { ...at, tables }),
    enabled: enabled && Boolean(connectionId) && tables.length > 0,
    staleTime: Infinity,
  });
}

export function useGeneratePreview(spec: GenerateSpec | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['generate-preview', spec],
    queryFn: () => {
      const { connectionId, ...body } = spec!;
      return api<GeneratePreview>('POST', `/connections/${connectionId}/generate/preview`, body);
    },
    enabled: enabled && Boolean(spec),
    retry: false,
    gcTime: 0,
  });
}
