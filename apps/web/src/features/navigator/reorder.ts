import type { PublicConnection } from '@dbstudio/shared';

/** Ordered list after moving `id` before `beforeId` (or to the end of `groupId`). */
export function reorderConnections(
  list: PublicConnection[],
  id: string,
  target: { groupId: string | null; beforeId?: string },
): { id: string; groupId: string | null; sortOrder: number }[] {
  const moving = list.find((c) => c.id === id);
  if (!moving) return [];
  const rest = list.filter((c) => c.id !== id);
  const moved = { ...moving, groupId: target.groupId };
  let idx = target.beforeId ? rest.findIndex((c) => c.id === target.beforeId) : -1;
  if (idx === -1) {
    // End of the target group (or of the whole list for the top level).
    const lastInGroup = rest.map((c) => c.groupId).lastIndexOf(target.groupId);
    idx = lastInGroup === -1 ? rest.length : lastInGroup + 1;
  }
  rest.splice(idx, 0, moved);
  return rest.map((c, i) => ({ id: c.id, groupId: c.groupId, sortOrder: i }));
}
