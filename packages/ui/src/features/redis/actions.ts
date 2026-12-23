import { useWorkspace } from '@/stores/workspace';

export interface RedisTabState extends Record<string, unknown> {
  connectionId: string;
  database: string;
  view?: 'browser' | 'console';
  match?: string;
}

/** Open (or focus) the key browser of a Redis database. */
export function openRedis(
  connectionId: string,
  name: string,
  database: string,
  view?: RedisTabState['view'],
): void {
  const ws = useWorkspace.getState();
  const id = `redis:${connectionId}:${database}`;
  ws.openTab({
    id,
    kind: 'redis',
    title: `${database} (${name})`,
    state: { connectionId, database },
  });
  if (view) ws.updateTab(id, { state: { view } });
}
