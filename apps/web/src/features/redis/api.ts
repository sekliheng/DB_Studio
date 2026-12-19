import { useInfiniteQuery } from '@tanstack/react-query';
import type {
  RedisKeyValue,
  RedisReply,
  RedisScanResult,
  RedisText,
  RedisType,
} from '@dbstudio/shared';
import { api } from '@/lib/api';
import { keyOf } from './text';

const post = <T>(id: string, path: string, body: object) =>
  api<T>('POST', `/connections/${id}/redis/${path}`, body);

export const redisKey = (id: string, database: string) => ['redis', id, database] as const;

export function useKeys(id: string, database: string, match: string, type: RedisType | undefined) {
  return useInfiniteQuery({
    queryKey: [...redisKey(id, database), 'scan', match, type ?? ''],
    queryFn: ({ pageParam }) =>
      post<RedisScanResult>(id, 'scan', { database, match, type, cursor: pageParam }),
    initialPageParam: '0',
    getNextPageParam: (last) => (last.cursor === '0' ? undefined : last.cursor),
    staleTime: Infinity,
    retry: false,
  });
}

export function useKeyValue(id: string, database: string, key: RedisText) {
  return useInfiniteQuery({
    queryKey: [...redisKey(id, database), 'value', keyOf(key)],
    queryFn: ({ pageParam }) => post<RedisKeyValue>(id, 'get', { database, key, from: pageParam }),
    initialPageParam: '0',
    getNextPageParam: (last) => last.next,
    staleTime: Infinity,
    retry: false,
  });
}

export const runCommand = (id: string, database: string, command: string, confirm?: boolean) =>
  post<RedisReply>(id, 'command', { database, command, confirm });
