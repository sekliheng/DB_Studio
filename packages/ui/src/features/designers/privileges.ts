import type { PrivilegeGrant, PrivilegeLevel } from '@dbstudio/shared';

/** One row of the privilege matrix: a grant target and the privileges held on it. */
export interface GrantRow {
  key: string;
  level: PrivilegeLevel;
  database?: string;
  schema?: string;
  object?: string;
  routineKind?: 'function' | 'procedure';
  signature?: string;
  column?: string;
  privileges: string[];
  grantOption: boolean;
}

const targetKey = (g: Omit<GrantRow, 'key' | 'privileges' | 'grantOption'>) =>
  JSON.stringify([
    g.level,
    g.database ?? '',
    g.schema ?? '',
    g.object ?? '',
    g.routineKind ?? '',
    g.signature ?? '',
    g.column ?? '',
  ]);

/** Group grants by target. A row has the grant option when any of its grants had it. */
export function toRows(grants: PrivilegeGrant[]): GrantRow[] {
  const rows = new Map<string, GrantRow>();
  for (const g of grants) {
    const { privilege, grantOption, ...target } = g;
    const key = targetKey(target);
    const row = rows.get(key) ?? { ...target, key, privileges: [], grantOption: false };
    row.privileges.push(privilege.toUpperCase());
    row.grantOption ||= grantOption;
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function fromRows(rows: GrantRow[]): PrivilegeGrant[] {
  return rows.flatMap(({ key: _k, privileges, grantOption, ...target }) =>
    privileges.map((privilege) => ({ ...target, privilege, grantOption })),
  );
}

export function newRow(level: PrivilegeLevel, target: Partial<GrantRow>): GrantRow {
  const t = { level, ...target };
  return { ...t, key: targetKey(t), privileges: [], grantOption: false } as GrantRow;
}

export function describeTarget(r: GrantRow): string {
  switch (r.level) {
    case 'server':
      return '*.*';
    case 'database':
      return r.database ?? '';
    case 'schema':
      return [r.database, r.schema].filter(Boolean).join('.');
    case 'column':
      return `${[r.database, r.schema, r.object].filter(Boolean).join('.')} (${r.column})`;
    case 'routine':
      return `${[r.database, r.schema, r.object].filter(Boolean).join('.')}(${r.signature ?? ''})`;
    default:
      return [r.database, r.schema, r.object].filter(Boolean).join('.');
  }
}

/** Sorted, comparable form (for "is the matrix dirty?"). */
export const grantsKey = (g: PrivilegeGrant[]) =>
  JSON.stringify(
    fromRows(toRows(g))
      .map((x) => JSON.stringify([targetKey(x), x.privilege, x.grantOption]))
      .sort(),
  );
