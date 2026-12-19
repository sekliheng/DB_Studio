import type { PrivilegeCatalog, PrivilegeGrant, UserDef } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import {
  diffPrivileges,
  grantTarget,
  privilegeName,
  type GrantBatch,
} from '../common/privileges.js';
import { oracleQualify, oracleQuoteIdent as q } from './ddl.js';
import type { OracleSession } from './session.js';

type Row = Record<string, unknown>;

export const ORACLE_PRIVILEGES: PrivilegeCatalog = {
  // System privileges; their grant option is WITH ADMIN OPTION.
  server: [
    'CREATE SESSION',
    'CREATE TABLE',
    'CREATE VIEW',
    'CREATE MATERIALIZED VIEW',
    'CREATE SEQUENCE',
    'CREATE SYNONYM',
    'CREATE PROCEDURE',
    'CREATE TRIGGER',
    'CREATE TYPE',
    'CREATE JOB',
    'UNLIMITED TABLESPACE',
    'SELECT ANY TABLE',
    'INSERT ANY TABLE',
    'UPDATE ANY TABLE',
    'DELETE ANY TABLE',
    'CREATE ANY TABLE',
    'ALTER ANY TABLE',
    'DROP ANY TABLE',
    'EXECUTE ANY PROCEDURE',
    'SELECT ANY DICTIONARY',
    'CREATE USER',
    'ALTER USER',
    'DROP USER',
    'CREATE ROLE',
    'GRANT ANY ROLE',
    'GRANT ANY PRIVILEGE',
    'GRANT ANY OBJECT PRIVILEGE',
    'ALTER SYSTEM',
  ],
  table: [
    'SELECT',
    'READ',
    'INSERT',
    'UPDATE',
    'DELETE',
    'ALTER',
    'INDEX',
    'REFERENCES',
    'DEBUG',
    'FLASHBACK',
    'ON COMMIT REFRESH',
    'QUERY REWRITE',
  ],
  column: ['INSERT', 'UPDATE', 'REFERENCES'],
  routine: ['EXECUTE', 'DEBUG'],
  sequence: ['SELECT', 'ALTER'],
};

/** Oracle passwords are quoted identifiers and cannot contain a double quote. */
function passwordSql(pw: string): string {
  if (/["\r\n\0]/.test(pw))
    throw new DriverError({
      message: 'Oracle passwords cannot contain double quotes or line breaks.',
      code: 'VALIDATION',
    });
  return `IDENTIFIED BY "${pw}"`;
}

function quotaSql(u: UserDef): string {
  const quota = (u.quota ?? '').trim().toUpperCase();
  if (!/^(UNLIMITED|\d+[KMGT]?)$/.test(quota) || !u.defaultTablespace)
    throw new DriverError({
      message: 'Enter a quota such as 100M or UNLIMITED, and a default tablespace.',
      code: 'VALIDATION',
    });
  return `QUOTA ${quota} ON ${q(u.defaultTablespace)}`;
}

/** A user, or a role when `login` is false. */
export function oracleSaveUser(u: UserDef, before?: UserDef): string[] {
  const role = u.login === false;
  const name = q(u.name);
  if (before && before.name !== u.name)
    throw new DriverError({
      message: `Oracle cannot rename a ${role ? 'role' : 'user'}.`,
      code: 'NOT_SUPPORTED',
    });
  const out: string[] = [];
  if (role) {
    if (!before) out.push(`CREATE ROLE ${name}${u.password ? ` ${passwordSql(u.password)}` : ''}`);
    else if (u.password) out.push(`ALTER ROLE ${name} ${passwordSql(u.password)}`);
  } else {
    const opts: string[] = [];
    if (u.password) opts.push(passwordSql(u.password));
    else if (!before)
      throw new DriverError({ message: 'A new user needs a password.', code: 'VALIDATION' });
    if (u.defaultTablespace && u.defaultTablespace !== before?.defaultTablespace)
      opts.push(`DEFAULT TABLESPACE ${q(u.defaultTablespace)}`);
    if (u.profile && u.profile !== before?.profile) opts.push(`PROFILE ${q(u.profile)}`);
    if ((u.quota ?? '') !== (before?.quota ?? ''))
      opts.push(quotaSql({ ...u, quota: u.quota || '0' }));
    if (u.passwordExpired && !before?.passwordExpired) opts.push('PASSWORD EXPIRE');
    if (Boolean(u.locked) !== Boolean(before?.locked))
      opts.push(`ACCOUNT ${u.locked ? 'LOCK' : 'UNLOCK'}`);
    if (opts.length) out.push(`${before ? 'ALTER' : 'CREATE'} USER ${name} ${opts.join(' ')}`);
  }
  const was = before?.memberOf ?? [];
  const now = u.memberOf ?? [];
  for (const r of now) if (!was.includes(r)) out.push(`GRANT ${q(r)} TO ${name}`);
  for (const r of was) if (!now.includes(r)) out.push(`REVOKE ${q(r)} FROM ${name}`);
  return out;
}

const on = (g: PrivilegeGrant) =>
  g.level === 'server' ? '' : ` ON ${oracleQualify({ schema: g.schema, name: g.object ?? '' })}`;

/** The table a column grant belongs to, as a table-level target. */
const tableOf = (g: PrivilegeGrant): PrivilegeGrant => ({
  ...g,
  level: 'table',
  column: undefined,
});
const objectKey = (g: PrivilegeGrant) => `${grantTarget(tableOf(g))}|${g.privilege.toUpperCase()}`;

/**
 * Oracle cannot revoke from a single column, nor take back only the grant option: both need the
 * whole privilege revoked and what is left granted again.
 */
export function oraclePrivilegeChanges(
  user: { name: string },
  before: PrivilegeGrant[],
  after: PrivilegeGrant[],
): string[] {
  const d = diffPrivileges(before, after);
  const who = q(user.name);
  const flat = (bs: GrantBatch[]) =>
    bs.flatMap((b) => b.privileges.map((privilege) => ({ ...b.target, privilege })));
  const removed = [...flat(d.revoke), ...flat(d.revokeGrantOption)];

  // Table and column grants of one privilege on one table are revoked together.
  const touched = new Set(removed.map(objectKey));
  const revokes = new Map<string, PrivilegeGrant[]>();
  for (const g of removed) {
    const t = g.level === 'column' ? tableOf(g) : g;
    const list = revokes.get(grantTarget(t)) ?? [];
    if (!list.some((x) => x.privilege === g.privilege)) list.push({ ...t, privilege: g.privilege });
    revokes.set(grantTarget(t), list);
  }
  const base = before.filter((g) => !touched.has(objectKey(g)));
  const again = diffPrivileges(base, after).grant;
  return [
    ...[...revokes.values()].map(
      (list) =>
        `REVOKE ${list.map((g) => privilegeName(g.privilege)).join(', ')}${on(list[0]!)} FROM ${who}`,
    ),
    ...again.map((b) => {
      const g = b.target;
      const privs = b.privileges
        .map((p) => privilegeName(p) + (g.level === 'column' ? ` (${q(g.column ?? '')})` : ''))
        .join(', ');
      const option = g.level === 'server' ? 'ADMIN' : 'GRANT';
      return `GRANT ${privs}${on(g)} TO ${who}${b.grantOption ? ` WITH ${option} OPTION` : ''}`;
    }),
  ];
}

/** Reads the DBA_ views: the connection needs SELECT_CATALOG_ROLE or similar. */
export async function oracleGetUser(s: OracleSession, key: { name: string }): Promise<UserDef> {
  const roles = async () =>
    (
      await s.rows<Row>(
        'SELECT granted_role AS r FROM dba_role_privs WHERE grantee = :1 ORDER BY 1',
        [key.name],
      )
    ).map((r) => String(r.R));
  const [u] = await s.rows<Row>(
    `SELECT u.account_status AS status, u.default_tablespace AS ts, u.profile,
            (SELECT CASE WHEN t.max_bytes = -1 THEN 'UNLIMITED' ELSE TO_CHAR(t.max_bytes) END
               FROM dba_ts_quotas t
              WHERE t.username = u.username AND t.tablespace_name = u.default_tablespace
                AND t.dropped = 'NO') AS quota
       FROM dba_users u WHERE u.username = :1`,
    [key.name],
  );
  if (u) {
    const quota = u.QUOTA == null || u.QUOTA === '0' ? undefined : String(u.QUOTA);
    return {
      name: key.name,
      login: true,
      locked: String(u.STATUS).includes('LOCKED'),
      passwordExpired: String(u.STATUS).includes('EXPIRED'),
      defaultTablespace: String(u.TS),
      profile: String(u.PROFILE),
      quota: quota && /^\d+$/.test(quota) ? shortBytes(Number(quota)) : quota,
      memberOf: await roles(),
    };
  }
  const [r] = await s.rows<Row>('SELECT role FROM dba_roles WHERE role = :1', [key.name]);
  if (!r) throw new DriverError({ message: `User ${key.name} was not found`, code: 'NOT_FOUND' });
  return { name: key.name, login: false, memberOf: await roles() };
}

function shortBytes(n: number): string {
  for (const [unit, size] of [
    ['G', 1024 ** 3],
    ['M', 1024 ** 2],
    ['K', 1024],
  ] as const)
    if (n % size === 0) return `${n / size}${unit}`;
  return String(n);
}

const ROUTINES: Record<string, 'function' | 'procedure'> = {
  FUNCTION: 'function',
  PROCEDURE: 'procedure',
  PACKAGE: 'procedure',
  TYPE: 'procedure',
};

export async function oracleListPrivileges(
  s: OracleSession,
  key: { name: string },
): Promise<PrivilegeGrant[]> {
  const sys = await s.rows<Row>(
    'SELECT privilege AS p, admin_option AS g FROM dba_sys_privs WHERE grantee = :1 ORDER BY 1',
    [key.name],
  );
  const objs = await s.rows<Row>(
    `SELECT owner, table_name AS obj, type, privilege AS p, grantable AS g FROM dba_tab_privs
      WHERE grantee = :1 AND type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SEQUENCE', 'FUNCTION', 'PROCEDURE', 'PACKAGE', 'TYPE')
      ORDER BY owner, table_name, privilege`,
    [key.name],
  );
  const cols = await s.rows<Row>(
    `SELECT owner, table_name AS obj, column_name AS col, privilege AS p, grantable AS g
       FROM dba_col_privs WHERE grantee = :1 ORDER BY owner, table_name, column_name, privilege`,
    [key.name],
  );
  const grant = (r: Row) => ({ privilege: String(r.P), grantOption: r.G === 'YES' });
  const target = (r: Row) => ({ schema: String(r.OWNER), object: String(r.OBJ) });
  return [
    ...sys.map((r) => ({ level: 'server' as const, ...grant(r) })),
    ...objs.map((r): PrivilegeGrant => {
      const routineKind = ROUTINES[String(r.TYPE)];
      if (routineKind) return { level: 'routine', ...target(r), routineKind, ...grant(r) };
      return { level: r.TYPE === 'SEQUENCE' ? 'sequence' : 'table', ...target(r), ...grant(r) };
    }),
    ...cols.map((r) => ({
      level: 'column' as const,
      ...target(r),
      column: String(r.COL),
      ...grant(r),
    })),
  ];
}

/** CREATE USER / CREATE ROLE; the password cannot be read back. */
export async function oracleUserDdl(s: OracleSession, name: string): Promise<string[]> {
  const u = await oracleGetUser(s, { name });
  return oracleSaveUser({ ...u, password: u.login === false ? undefined : '<password>' });
}
