import type { FilterGroup, FilterNode } from '@dbstudio/shared';

export interface ColumnLayout {
  /** Column names in display order (names missing here keep result order at the end). */
  order?: string[];
  hidden?: string[];
  pinned?: string[];
}

/** Visible column names in display order, pinned first. */
export function layoutColumns(all: string[], l: ColumnLayout): string[] {
  const order = [...(l.order ?? []).filter((n) => all.includes(n))];
  for (const n of all) if (!order.includes(n)) order.push(n);
  const visible = order.filter((n) => !l.hidden?.includes(n));
  const pinned = visible.filter((n) => l.pinned?.includes(n));
  return [...pinned, ...visible.filter((n) => !pinned.includes(n))];
}

export interface FilterValue {
  filter?: FilterGroup;
  where?: string;
}

export const emptyGroup = (): FilterGroup => ({ kind: 'group', op: 'and', children: [] });

/** Number of enabled conditions, for the toolbar badge. */
export function activeConditions(node: FilterNode | undefined): number {
  if (!node || node.enabled === false) return 0;
  if (node.kind === 'cond') return 1;
  return node.children.reduce((n, c) => n + activeConditions(c), 0);
}
