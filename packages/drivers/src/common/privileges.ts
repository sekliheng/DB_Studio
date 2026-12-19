import type { PrivilegeGrant } from '@dbstudio/shared';
import { DriverError } from './errors.js';

/** Identity of the object a grant is on (everything but privilege and grant option). */
export const grantTarget = (g: PrivilegeGrant) =>
  JSON.stringify([
    g.level,
    g.database ?? '',
    g.schema ?? '',
    g.object ?? '',
    g.routineKind ?? '',
    g.signature ?? '',
    g.column ?? '',
  ]);

const grantKey = (g: PrivilegeGrant) => `${grantTarget(g)}|${g.privilege.toUpperCase()}`;

/** Privilege names are keywords, not identifiers: they cannot be quoted, so check them. */
export function privilegeName(p: string): string {
  if (!/^[A-Za-z][A-Za-z _]*$/.test(p))
    throw new DriverError({ message: `Invalid privilege: ${p}`, code: 'VALIDATION' });
  return p.toUpperCase();
}

export interface GrantBatch {
  /** One grant of the batch; target fields are shared by all. */
  target: PrivilegeGrant;
  privileges: string[];
  grantOption: boolean;
}

export interface PrivilegeDelta {
  grant: GrantBatch[];
  revoke: GrantBatch[];
  /** Privileges that keep the grant but lose the grant option. */
  revokeGrantOption: GrantBatch[];
}

function batch(list: PrivilegeGrant[], withOption: (g: PrivilegeGrant) => boolean): GrantBatch[] {
  const map = new Map<string, GrantBatch>();
  for (const g of list) {
    const opt = withOption(g);
    const k = `${grantTarget(g)}|${opt}`;
    const b = map.get(k) ?? { target: g, privileges: [], grantOption: opt };
    b.privileges.push(g.privilege);
    map.set(k, b);
  }
  return [...map.values()];
}

/** GRANT / REVOKE batches that turn `before` into `after`. */
export function diffPrivileges(before: PrivilegeGrant[], after: PrivilegeGrant[]): PrivilegeDelta {
  const old = new Map(before.map((g) => [grantKey(g), g]));
  const neu = new Map(after.map((g) => [grantKey(g), g]));
  const added = after.filter((g) => {
    const o = old.get(grantKey(g));
    return !o || (g.grantOption && !o.grantOption);
  });
  const removed = before.filter((g) => !neu.has(grantKey(g)));
  const lostOption = after.filter((g) => {
    const o = old.get(grantKey(g));
    return o && o.grantOption && !g.grantOption;
  });
  return {
    grant: batch(added, (g) => g.grantOption),
    revoke: batch(removed, () => false),
    revokeGrantOption: batch(lostOption, () => false),
  };
}

/** Pick a dollar-quote tag that does not occur in the body (PostgreSQL). */
export function dollarQuote(body: string): string {
  let tag = '$body$';
  for (let i = 1; body.includes(tag); i++) tag = `$body${i}$`;
  return `${tag}\n${body.replace(/^\n+|\s+$/g, '')}\n${tag}`;
}
