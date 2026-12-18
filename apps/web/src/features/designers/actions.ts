import type { ObjectRef, ObjectType } from '@dbstudio/shared';
import i18n from '@/i18n';
import { useWorkspace } from '@/stores/workspace';
import type { DesignerKind, DesignerState } from './state';

const KIND_BY_TYPE: Partial<Record<ObjectType, DesignerKind>> = {
  table: 'table',
  view: 'view',
  materializedView: 'view',
  function: 'routine',
  procedure: 'routine',
  trigger: 'trigger',
  event: 'event',
  sequence: 'sequence',
  index: 'index',
  user: 'user',
  role: 'user',
};

export function designerKindFor(type: ObjectType): DesignerKind | undefined {
  return KIND_BY_TYPE[type];
}

/** Open (or focus) the designer of an existing object. */
export function openDesigner(connectionId: string, ref: ObjectRef & { host?: string }): void {
  // Existing indexes are edited in their table's Indexes tab.
  if (ref.type === 'index' && ref.parent)
    return openDesigner(connectionId, {
      ...ref,
      type: 'table',
      name: ref.parent,
      parent: undefined,
    });
  const designer = designerKindFor(ref.type);
  if (!designer) return;
  const id = `design:${connectionId}:${ref.type}:${ref.database ?? ''}:${ref.schema ?? ''}:${ref.parent ?? ''}:${ref.name}:${ref.signature ?? ''}`;
  const ws = useWorkspace.getState();
  if (ws.tabs.some((t) => t.id === id)) return ws.activate(id);
  const state: DesignerState = {
    designer,
    connectionId,
    database: ref.database,
    schema: ref.schema,
    name: ref.name,
    objectType: ref.type,
    parent: ref.parent,
    signature: ref.signature,
    host: ref.host,
  };
  ws.openTab({
    id,
    kind: 'designer',
    title: [ref.schema, ref.name].filter(Boolean).join('.'),
    state: state as unknown as Record<string, unknown>,
  });
}

/** Open a designer for a new object of `type` in `path`. */
export function openNewDesigner(
  connectionId: string,
  type: ObjectType,
  path: { database?: string; schema?: string; parent?: string },
): void {
  const designer = designerKindFor(type);
  if (!designer) return;
  const state: DesignerState = { designer, connectionId, objectType: type, ...path };
  useWorkspace.getState().openTab({
    kind: 'designer',
    title: i18n.t('designer.newTitle', { type: i18n.t(`designer.kinds.${type}`) }),
    state: state as unknown as Record<string, unknown>,
  });
}

/** Retitle and re-key a "new object" tab once it has been created. */
export function designerSaved(tabId: string, patch: Partial<DesignerState>, title: string): void {
  useWorkspace.getState().updateTab(tabId, {
    title,
    translate: false,
    state: patch as unknown as Record<string, unknown>,
  });
}
