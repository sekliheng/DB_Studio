import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConnectionGroup,
  ConnectionInput,
  ConnectionsExportFile,
  DriverCapabilities,
  PrivilegeCatalog,
  Engine,
  ObjectPath,
  ObjectRef,
  ObjectSummary,
  ObjectType,
  PublicConnection,
  ServerInfo,
  TableStructure,
} from '@dbstudio/shared';
import { api } from '@/lib/api';

export const connKeys = {
  list: ['connections'] as const,
  drivers: ['drivers'] as const,
  meta: (id: string) => ['meta', id] as const,
};

export function useConnections() {
  return useQuery({
    queryKey: connKeys.list,
    queryFn: () =>
      api<{ connections: PublicConnection[]; groups: ConnectionGroup[] }>('GET', '/connections'),
  });
}

export function useConnection(id: string | undefined) {
  const list = useConnections();
  return id ? list.data?.connections.find((c) => c.id === id) : undefined;
}

export function useDrivers() {
  return useQuery({
    queryKey: connKeys.drivers,
    queryFn: () =>
      api<{
        drivers: {
          engine: Engine;
          capabilities: DriverCapabilities;
          privileges: PrivilegeCatalog;
        }[];
      }>('GET', '/drivers'),
    staleTime: Infinity,
  });
}

export function usePrivilegeCatalog(engine: Engine | undefined): PrivilegeCatalog | undefined {
  const drivers = useDrivers();
  return drivers.data?.drivers.find((d) => d.engine === engine)?.privileges;
}

export function useCapabilities(engine: Engine | undefined): DriverCapabilities | undefined {
  const drivers = useDrivers();
  return drivers.data?.drivers.find((d) => d.engine === engine)?.capabilities;
}

function useInvalidateList() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: connKeys.list });
}

export function useSaveConnection() {
  const invalidate = useInvalidateList();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: ConnectionInput }) =>
      id
        ? api<PublicConnection>('PUT', `/connections/${id}`, input)
        : api<PublicConnection>('POST', '/connections', input),
    onSuccess: (c) => {
      void invalidate();
      // Editing closes server sessions; cached metadata may be stale.
      void qc.removeQueries({ queryKey: connKeys.meta(c.id) });
    },
  });
}

export function useTestConnection() {
  return useMutation({
    mutationFn: (input: ConnectionInput & { id?: string }) =>
      api<{ ok: true; serverVersion: string; durationMs: number }>(
        'POST',
        '/connections/test',
        input,
      ),
  });
}

export function useDeleteConnection() {
  const invalidate = useInvalidateList();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/connections/${id}`),
    onSuccess: () => void invalidate(),
  });
}

export function useDuplicateConnection() {
  const invalidate = useInvalidateList();
  return useMutation({
    mutationFn: (id: string) => api<PublicConnection>('POST', `/connections/${id}/duplicate`),
    onSuccess: () => void invalidate(),
  });
}

export function useOpenConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, password }: { id: string; password?: string }) =>
      api<{ server: ServerInfo; capabilities: DriverCapabilities }>(
        'POST',
        `/connections/${id}/open`,
        { password },
      ),
    onSuccess: (data, { id }) => qc.setQueryData([...connKeys.meta(id), 'info'], data),
  });
}

export function useCloseConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('POST', `/connections/${id}/close`),
    onSuccess: (_d, id) => qc.removeQueries({ queryKey: connKeys.meta(id) }),
  });
}

export function useReorder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      connections: { id: string; groupId: string | null; sortOrder: number }[];
    }) => api<void>('PUT', '/connections/order', { ...body, groups: [] }),
    onMutate: async (body) => {
      // Optimistic: apply the new order immediately.
      await qc.cancelQueries({ queryKey: connKeys.list });
      const prev = qc.getQueryData<{ connections: PublicConnection[]; groups: ConnectionGroup[] }>(
        connKeys.list,
      );
      if (prev) {
        const byId = new Map(body.connections.map((c) => [c.id, c]));
        const connections = prev.connections
          .map((c) => (byId.has(c.id) ? { ...c, ...byId.get(c.id)! } : c))
          .sort((a, b) => a.sortOrder - b.sortOrder);
        qc.setQueryData(connKeys.list, { ...prev, connections });
      }
      return { prev };
    },
    onError: (_e, _b, ctx) => ctx?.prev && qc.setQueryData(connKeys.list, ctx.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: connKeys.list }),
  });
}

export function useGroupMutations() {
  const invalidate = useInvalidateList();
  const opts = { onSuccess: () => void invalidate() };
  return {
    create: useMutation({
      mutationFn: (name: string) => api<ConnectionGroup>('POST', '/connection-groups', { name }),
      ...opts,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) =>
        api<ConnectionGroup>('PATCH', `/connection-groups/${id}`, { name }),
      ...opts,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>('DELETE', `/connection-groups/${id}`),
      ...opts,
    }),
  };
}

export function useExportConnections() {
  return useMutation({
    mutationFn: (body: { ids?: string[]; includeSecrets: boolean; passphrase: string }) =>
      api<ConnectionsExportFile>('POST', '/connections/export', body),
  });
}

export function useImportConnections() {
  const invalidate = useInvalidateList();
  return useMutation({
    mutationFn: (body: { file: ConnectionsExportFile; passphrase: string }) =>
      api<{ imported: number }>('POST', '/connections/import', body),
    onSuccess: () => void invalidate(),
  });
}

/* ---------------- metadata ---------------- */

function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function useServerInfo(id: string, enabled = true) {
  return useQuery({
    queryKey: [...connKeys.meta(id), 'info'],
    queryFn: () =>
      api<{ server: ServerInfo; capabilities: DriverCapabilities }>(
        'GET',
        `/connections/${id}/meta/info`,
      ),
    enabled,
    staleTime: 60_000,
  });
}

export function useDatabases(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...connKeys.meta(id), 'databases'],
    queryFn: async () =>
      (await api<{ databases: string[] }>('GET', `/connections/${id}/meta/databases`)).databases,
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Schemas of a database, or of the connection itself when the engine has no databases (Oracle). */
export function useSchemas(id: string, database: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [...connKeys.meta(id), 'schemas', database],
    queryFn: async () =>
      (
        await api<{ schemas: string[] }>(
          'GET',
          `/connections/${id}/meta/schemas${qs({ database })}`,
        )
      ).schemas,
    enabled,
    staleTime: 5 * 60_000,
  });
}

const objectsQuery = (id: string, path: ObjectPath, type: ObjectType) => ({
  queryKey: [...connKeys.meta(id), 'objects', path.database ?? '', path.schema ?? '', type],
  queryFn: async () =>
    (
      await api<{ objects: ObjectSummary[] }>(
        'GET',
        `/connections/${id}/meta/objects${qs({ database: path.database, schema: path.schema, type })}`,
      )
    ).objects,
  staleTime: 5 * 60_000,
});

/** The objects of several types (shares the cache with `useObjects`). */
export function useObjectsOfTypes(
  id: string,
  path: ObjectPath,
  types: ObjectType[],
  enabled: boolean,
) {
  return useQueries({
    queries: types.map((type) => ({ ...objectsQuery(id, path, type), enabled })),
  });
}

export function useObjects(id: string, path: ObjectPath, type: ObjectType, enabled: boolean) {
  return useQuery({ ...objectsQuery(id, path, type), enabled });
}

export function useDDL(id: string, ref: ObjectRef | undefined) {
  return useQuery({
    queryKey: [...connKeys.meta(id), 'ddl', ref],
    queryFn: async () =>
      (
        await api<{ ddl: string }>(
          'GET',
          `/connections/${id}/meta/ddl${qs({
            database: ref!.database,
            schema: ref!.schema,
            type: ref!.type,
            name: ref!.name,
            parent: ref!.parent,
            signature: ref!.signature,
          })}`,
        )
      ).ddl,
    enabled: Boolean(ref),
    staleTime: 60_000,
  });
}

/** Query options for one table's structure (shared by the designer and the query builder). */
export const tableStructureQuery = (
  id: string,
  ref: (ObjectPath & { name: string }) | undefined,
) => ({
  queryKey: [...connKeys.meta(id), 'table', ref],
  queryFn: async () =>
    (
      await api<{ table: TableStructure }>(
        'GET',
        `/connections/${id}/meta/table${qs({ database: ref!.database, schema: ref!.schema, name: ref!.name })}`,
      )
    ).table,
  enabled: Boolean(ref),
  staleTime: 60_000,
});

export function useTableStructure(id: string, ref: (ObjectPath & { name: string }) | undefined) {
  return useQuery(tableStructureQuery(id, ref));
}

export async function fetchDDL(id: string, ref: ObjectRef): Promise<string> {
  return (
    await api<{ ddl: string }>(
      'GET',
      `/connections/${id}/meta/ddl${qs({ database: ref.database, schema: ref.schema, type: ref.type, name: ref.name, parent: ref.parent, signature: ref.signature })}`,
    )
  ).ddl;
}
