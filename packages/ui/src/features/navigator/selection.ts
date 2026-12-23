import type { Selection } from '@/stores/navigator';

/** Connection / database / schema implied by the navigator selection (for "New query"). */
export function selectionTarget(sel: Selection): {
  connectionId?: string;
  database?: string;
  schema?: string;
} {
  if (!sel) return {};
  if (sel.kind === 'connection') return { connectionId: sel.connectionId };
  if (sel.kind === 'object')
    return {
      connectionId: sel.connectionId,
      database: sel.object.database,
      schema: sel.object.schema,
    };
  return { connectionId: sel.connectionId, database: sel.path.database, schema: sel.path.schema };
}
