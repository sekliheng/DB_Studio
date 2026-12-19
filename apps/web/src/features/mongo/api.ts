import { useQuery } from '@tanstack/react-query';
import type {
  MongoAggregate,
  MongoAnalysis,
  MongoDocs,
  MongoFind,
  MongoIndex,
  MongoRef,
} from '@dbstudio/shared';
import { api } from '@/lib/api';

const post = <T>(id: string, path: string, body: object) =>
  api<T>('POST', `/connections/${id}/mongo/${path}`, body);

export const mongoKey = (id: string, ref: MongoRef) =>
  ['mongo', id, ref.database, ref.collection] as const;

export const findDocs = (id: string, q: Partial<MongoFind> & MongoRef) =>
  post<MongoDocs>(id, 'find', q);
export const aggregate = (id: string, q: Omit<MongoAggregate, 'limit'> & { limit?: number }) =>
  post<MongoDocs>(id, 'aggregate', q);
export const analyze = (id: string, ref: MongoRef, sample: number) =>
  post<MongoAnalysis>(id, 'analyze', { ...ref, sample });

/** A page of documents; `null` while the query text is invalid. */
export function useFind(id: string, q: MongoFind | null) {
  return useQuery({
    queryKey: [...mongoKey(id, q ?? { database: '', collection: '' }), 'find', q],
    queryFn: () => findDocs(id, q!),
    enabled: q !== null,
    placeholderData: (prev) => prev,
    staleTime: Infinity,
    retry: false,
  });
}

export function useCount(id: string, q: MongoFind | null) {
  const body = q && { database: q.database, collection: q.collection, filter: q.filter };
  return useQuery({
    queryKey: [...mongoKey(id, q ?? { database: '', collection: '' }), 'count', body?.filter],
    queryFn: () => post<{ count: number }>(id, 'count', body!).then((r) => r.count),
    enabled: q !== null,
    staleTime: Infinity,
    retry: false,
  });
}

export function useIndexes(id: string, ref: MongoRef) {
  return useQuery({
    queryKey: [...mongoKey(id, ref), 'indexes'],
    queryFn: () => post<{ indexes: MongoIndex[] }>(id, 'indexes', ref).then((r) => r.indexes),
    retry: false,
  });
}
