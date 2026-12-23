import { useQuery } from '@tanstack/react-query';
import type {
  DesignRequest,
  DesignResult,
  ObjectDefinition,
  ObjectRef,
  PrivilegeCatalog,
  PrivilegeGrant,
  UserDef,
} from '@dbstudio/shared';
import { api } from '@/lib/api';

export function runDesign(connectionId: string, body: DesignRequest) {
  return api<DesignResult>('POST', `/connections/${connectionId}/design`, body);
}

const qs = (o: Record<string, string | undefined>) =>
  new URLSearchParams(
    Object.entries(o).filter((e): e is [string, string] => e[1] != null),
  ).toString();

export function useDefinition(connectionId: string, ref: ObjectRef | undefined) {
  return useQuery({
    queryKey: ['meta', connectionId, 'definition', ref],
    enabled: Boolean(ref),
    retry: false,
    staleTime: Infinity,
    queryFn: () =>
      api<{ definition: ObjectDefinition }>(
        'GET',
        `/connections/${connectionId}/meta/definition?${qs({
          type: ref!.type,
          name: ref!.name,
          database: ref!.database,
          schema: ref!.schema,
          parent: ref!.parent,
          signature: ref!.signature,
        })}`,
      ).then((r) => r.definition),
  });
}

export interface UserDetail {
  user: UserDef;
  grants: PrivilegeGrant[];
  catalog: PrivilegeCatalog;
}

export function useUserDetail(
  connectionId: string,
  key: { name: string; host?: string; database?: string } | undefined,
) {
  return useQuery({
    queryKey: ['meta', connectionId, 'user', key],
    enabled: Boolean(key),
    retry: false,
    staleTime: Infinity,
    queryFn: () =>
      api<UserDetail>(
        'GET',
        `/connections/${connectionId}/meta/user?${qs({ name: key!.name, host: key!.host, database: key!.database })}`,
      ),
  });
}
