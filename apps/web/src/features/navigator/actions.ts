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

export async function copyDDL(connectionId: string, ref: ObjectRef): Promise<void> {
  try {
    await copyText(await fetchDDL(connectionId, ref), i18n.t('navigator.ddlCopied'));
  } catch (e) {
    toast.error((e as Error).message);
  }
}
