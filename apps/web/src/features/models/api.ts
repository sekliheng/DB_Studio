import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Engine,
  ModelDdlResult,
  ModelDetail,
  ModelDocument,
  ModelSummary,
  ReverseEngineerInput,
  StructureCompareResult,
} from '@dbstudio/shared';
import { api } from '@/lib/api';
import type { EndpointInit } from '@/features/jobs/store';

export const modelKeys = {
  list: ['models'] as const,
  one: (id: string) => ['models', id] as const,
};

export function useModels() {
  return useQuery({
    queryKey: modelKeys.list,
    queryFn: async () => (await api<{ models: ModelSummary[] }>('GET', '/models')).models,
  });
}

export function useModel(id: string | undefined) {
  return useQuery({
    queryKey: modelKeys.one(id ?? ''),
    queryFn: async () => (await api<{ model: ModelDetail }>('GET', `/models/${id}`)).model,
    enabled: Boolean(id),
    staleTime: Infinity,
  });
}

export function useSaveModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name, document }: { id?: string; name: string; document: ModelDocument }) =>
      api<{ model: ModelDetail }>(id ? 'PUT' : 'POST', id ? `/models/${id}` : '/models', {
        name,
        document,
      }).then((r) => r.model),
    onSuccess: (m) => {
      qc.setQueryData(modelKeys.one(m.id), m);
      void qc.invalidateQueries({ queryKey: modelKeys.list, exact: true });
    },
  });
}

export function useDeleteModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/models/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: modelKeys.list, exact: true }),
  });
}

export async function reverseEngineer(input: ReverseEngineerInput): Promise<ModelDocument> {
  return (await api<{ document: ModelDocument }>('POST', '/models/reverse', input)).document;
}

export function modelDdl(document: ModelDocument): Promise<ModelDdlResult> {
  return api<ModelDdlResult>('POST', '/models/ddl', { document });
}

export async function convertModel(
  document: ModelDocument,
  engine: Engine,
): Promise<ModelDocument> {
  return (await api<{ document: ModelDocument }>('POST', '/models/convert', { document, engine }))
    .document;
}

export function compareModel(id: string, target: EndpointInit): Promise<StructureCompareResult> {
  return api<StructureCompareResult>('POST', `/models/${id}/compare`, { target });
}
