import type { ObjectSummary } from '@dbstudio/shared';

/** Drag-and-drop type of a navigator table or view, dropped on the query builder canvas. */
export const OBJECT_DRAG_TYPE = 'application/x-dbstudio-object';

export interface DraggedObject {
  connectionId: string;
  object: ObjectSummary;
}

export function readDraggedObject(data: DataTransfer): DraggedObject | undefined {
  const raw = data.getData(OBJECT_DRAG_TYPE);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as DraggedObject;
  } catch {
    return undefined;
  }
}
