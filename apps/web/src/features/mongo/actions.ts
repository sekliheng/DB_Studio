import { useWorkspace } from '@/stores/workspace';

export type MongoView = 'documents' | 'aggregate' | 'indexes' | 'schema';

export interface StageState {
  id: string;
  op: string;
  body: string;
  off?: boolean;
}

export interface MongoTabState extends Record<string, unknown> {
  connectionId: string;
  database: string;
  collection: string;
  view?: MongoView;
  /** Query bar texts and pipeline, restored after a reload. */
  filter?: string;
  projection?: string;
  sort?: string;
  stages?: StageState[];
}

export const collectionTabId = (connectionId: string, database: string, collection: string) =>
  `collection:${connectionId}:${database}:${collection}`;

/** Open (or focus) a collection. */
export function openCollection(
  connectionId: string,
  database: string,
  collection: string,
  view?: MongoView,
): void {
  const ws = useWorkspace.getState();
  const id = collectionTabId(connectionId, database, collection);
  ws.openTab({
    id,
    kind: 'collection',
    title: collection,
    state: { connectionId, database, collection },
  });
  if (view) ws.updateTab(id, { state: { view } });
}
