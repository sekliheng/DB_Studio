import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConnectionShare,
  ProjectDetail,
  ProjectRole,
  ProjectSummary,
  ShareConnection,
  SharedItemKind,
} from '@dbstudio/shared';
import { useAuthConfig } from '@/features/auth/hooks';
import { api } from '@/lib/api';

const PROJECTS = ['projects'] as const;

/** Sharing needs more than one account, so the desktop app does not offer it. */
export function useCanShare(): boolean {
  const config = useAuthConfig();
  return config.data?.desktop === false;
}

export function useProjects() {
  return useQuery({
    queryKey: PROJECTS,
    queryFn: async () => (await api<{ projects: ProjectSummary[] }>('GET', '/projects')).projects,
    enabled: useCanShare(),
  });
}

export function useProject(id: string | undefined) {
  return useQuery({
    queryKey: [...PROJECTS, id],
    queryFn: async () => (await api<{ project: ProjectDetail }>('GET', `/projects/${id}`)).project,
    enabled: Boolean(id),
  });
}

/** Lists whose content depends on projects. */
const ITEM_KEYS = [
  PROJECTS,
  ['saved-queries'],
  ['models'],
  ['charts'],
  ['dashboards'],
  ['profiles'],
];

export function useProjectMutations() {
  const qc = useQueryClient();
  const onSuccess = async () => {
    await Promise.all(
      [...ITEM_KEYS, ['connections']].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
  };
  return {
    create: useMutation({
      mutationFn: async (name: string) =>
        (await api<{ project: ProjectDetail }>('POST', '/projects', { name })).project,
      onSuccess,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) =>
        api('PATCH', `/projects/${id}`, { name }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api('DELETE', `/projects/${id}`),
      onSuccess,
    }),
    setMember: useMutation({
      mutationFn: ({ id, ...body }: { id: string; email: string; role: ProjectRole }) =>
        api('POST', `/projects/${id}/members`, body),
      onSuccess,
    }),
    removeMember: useMutation({
      mutationFn: ({ id, userId }: { id: string; userId: string }) =>
        api('DELETE', `/projects/${id}/members/${userId}`),
      onSuccess,
    }),
  };
}

/** Place an item in a project, or take it out of one (`null`). */
export function useShareItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: SharedItemKind; id: string; projectId: string | null }) =>
      api('PUT', `/shared-items/${v.kind}/${v.id}`, { projectId: v.projectId }),
    onSuccess: async () => {
      await Promise.all(ITEM_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
}

export function useConnectionShares(connectionId: string) {
  const qc = useQueryClient();
  const queryKey = ['shares', connectionId];
  const path = `/connections/${connectionId}/shares`;
  const onSuccess = (r: { shares: ConnectionShare[] }) => {
    qc.setQueryData(queryKey, r);
    void qc.invalidateQueries({ queryKey: PROJECTS });
  };
  return {
    list: useQuery({
      queryKey,
      queryFn: () => api<{ shares: ConnectionShare[] }>('GET', path),
    }),
    set: useMutation({
      mutationFn: (body: ShareConnection) => api<{ shares: ConnectionShare[] }>('POST', path, body),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (shareId: string) =>
        api<{ shares: ConnectionShare[] }>('DELETE', `${path}/${shareId}`),
      onSuccess,
    }),
  };
}
