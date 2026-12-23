import type { ObjectPath, ObjectRef, ObjectType } from '@dbstudio/shared';
import i18n from '@/i18n';
import { toast } from '@/lib/toast';
import { copyText } from '@/lib/clipboard';

export { copyText };
import { useWorkspace } from '@/stores/workspace';
import { fetchDDL } from '@/features/connections/api';

export function objectTypeLabel(type: ObjectType): string {
  return i18n.t(`objectTypes.${type}`);
}

/** Open (or focus) the object list tab for a folder. */
export function openObjectList(
  connectionId: string,
  connectionName: string,
  path: ObjectPath,
  type: ObjectType,
): void {
  const where = [path.database, path.schema].filter(Boolean).join('.');
  const id = `objects:${connectionId}:${path.database ?? ''}:${path.schema ?? ''}:${type}`;
  const ws = useWorkspace.getState();
  if (ws.tabs.some((t) => t.id === id)) {
    ws.activate(id);
    return;
  }
  ws.openTab({
    id,
    kind: 'objects',
    title: `${objectTypeLabel(type)}${where ? ` · ${where}` : ''} (${connectionName})`,
    state: { connectionId, database: path.database, schema: path.schema, type },
  });
}

/** Open (or focus) the data viewer of a table or view. */
export function openTableData(connectionId: string, object: ObjectRef): void {
  const id = `data:${connectionId}:${object.database ?? ''}:${object.schema ?? ''}:${object.name}`;
  const ws = useWorkspace.getState();
  if (ws.tabs.some((t) => t.id === id)) {
    ws.activate(id);
    return;
  }
  ws.openTab({
    id,
    kind: 'data',
    title: [object.schema, object.name].filter(Boolean).join('.'),
    state: {
      connectionId,
      database: object.database,
      schema: object.schema,
      table: object.name,
      objectType: object.type,
    },
  });
}

/** Object types whose rows the data viewer can show. */
export const DATA_OBJECT_TYPES: ObjectType[] = ['table', 'view', 'materializedView'];

export async function copyDDL(connectionId: string, ref: ObjectRef): Promise<void> {
  try {
    await copyText(await fetchDDL(connectionId, ref), i18n.t('navigator.ddlCopied'));
  } catch (e) {
    toast.error((e as Error).message);
  }
}
