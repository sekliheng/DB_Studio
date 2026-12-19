import type { PrivilegeCatalog, PrivilegeGrant, PrivilegeLevel, UserDef } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import {
  diffPrivileges,
  grantTarget,
  privilegeName,
  type GrantBatch,
} from '../common/privileges.js';
import { mssqlQualify, mssqlQuoteIdent, nstr } from './ddl.js';
import type { MssqlSession } from './session.js';

type Row = Record<string, unknown>;
type Account = Pick<UserDef, 'name' | 'host' | 'databaseUsers'>;

const DATA = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

export const MSSQL_PRIVILEGES: PrivilegeCatalog = {
  server: [
    'CONNECT SQL',
    'CONTROL SERVER',
    'VIEW ANY DATABASE',
    'VIEW ANY DEFINITION',
    'VIEW SERVER STATE',
    'CREATE ANY DATABASE',
    'ALTER ANY DATABASE',
    'ALTER ANY LOGIN',
    'ALTER ANY CONNECTION',
    'ALTER SETTINGS',
    'ALTER SERVER STATE',
    'ALTER TRACE',
    'ADMINISTER BULK OPERATIONS',
    'SHUTDOWN',
  ],
  database: [
    'CONNECT',
    ...DATA,
    'EXECUTE',
    'REFERENCES',
    'ALTER',
    'CONTROL',
    'VIEW DEFINITION',
    'VIEW DATABASE STATE',
    'SHOWPLAN',
    'CREATE SCHEMA',
    'CREATE TABLE',
    'CREATE VIEW',
    'CREATE PROCEDURE',
    'CREATE FUNCTION',
    'BACKUP DATABASE',
  ],
  schema: [
    ...DATA,
    'EXECUTE',
    'REFERENCES',
    'ALTER',
    'CONTROL',
    'VIEW DEFINITION',
    'CREATE SEQUENCE',
  ],
  table: [...DATA, 'REFERENCES', 'ALTER', 'CONTROL', 'VIEW DEFINITION'],
  column: ['SELECT', 'UPDATE', 'REFERENCES'],
  routine: ['EXECUTE', 'SELECT', 'REFERENCES', 'ALTER', 'CONTROL', 'VIEW DEFINITION'],
  sequence: ['UPDATE', 'REFERENCES', 'ALTER', 'CONTROL', 'VIEW DEFINITION'],
};

/**
 * Run a statement in another database. Unlike USE this leaves the session where it was, and
 * server permissions can only be granted from master.
 */
const inDatabase = (db: string, sql: string) =>
  `EXEC ${mssqlQuoteIdent(db)}.sys.sp_executesql ${nstr(sql)}`;

const q = mssqlQuoteIdent;
const added = (now: string[] = [], was: string[] = []) => now.filter((x) => !was.includes(x));

function createLogin(u: UserDef): string {
  const db = u.defaultDatabase ? `DEFAULT_DATABASE = ${q(u.defaultDatabase)}` : '';
  // DOMAIN\name is a Windows account; it has no password here.
  if (u.name.includes('\\')) return `CREATE LOGIN ${q(u.name)} FROM WINDOWS${db && ` WITH ${db}`}`;
  if (!u.password)
    throw new DriverError({ message: 'A new login needs a password.', code: 'VALIDATION' });
  return `CREATE LOGIN ${q(u.name)} WITH PASSWORD = ${nstr(u.password)}${db && `, ${db}`}`;
}

/** A login (server level), its server roles, and its user and roles in each database. */
export function mssqlSaveUser(u: UserDef, before?: UserDef): string[] {
  const out: string[] = [];
  const login = q(u.name);
  if (!before) out.push(createLogin(u));
  else {
    if (before.name !== u.name) out.push(`ALTER LOGIN ${q(before.name)} WITH NAME = ${login}`);
    if (u.password) out.push(`ALTER LOGIN ${login} WITH PASSWORD = ${nstr(u.password)}`);
    if (u.defaultDatabase && u.defaultDatabase !== before.defaultDatabase)
      out.push(`ALTER LOGIN ${login} WITH DEFAULT_DATABASE = ${q(u.defaultDatabase)}`);
  }
  if (Boolean(u.locked) !== Boolean(before?.locked))
    out.push(`ALTER LOGIN ${login} ${u.locked ? 'DISABLE' : 'ENABLE'}`);
  for (const r of added(u.memberOf, before?.memberOf))
    out.push(`ALTER SERVER ROLE ${q(r)} ADD MEMBER ${login}`);
  for (const r of added(before?.memberOf, u.memberOf))
    out.push(`ALTER SERVER ROLE ${q(r)} DROP MEMBER ${login}`);

  const old = new Map((before?.databaseUsers ?? []).map((m) => [m.database, m]));
  const now = new Map((u.databaseUsers ?? []).map((m) => [m.database, m]));
  for (const [db, m] of old)
    if (!now.has(db)) out.push(inDatabase(db, `DROP USER ${q(m.user ?? before!.name)}`));
  for (const [db, m] of now) {
    const was = old.get(db);
    const user = was ? (was.user ?? before!.name) : (m.user ?? u.name);
    if (!was) out.push(inDatabase(db, `CREATE USER ${q(user)} FOR LOGIN ${login}`));
    for (const r of added(m.roles, was?.roles))
      out.push(inDatabase(db, `ALTER ROLE ${q(r)} ADD MEMBER ${q(user)}`));
    for (const r of added(was?.roles, m.roles))
      out.push(inDatabase(db, `ALTER ROLE ${q(r)} DROP MEMBER ${q(user)}`));
  }
  return out;
}

function onClause(g: PrivilegeGrant): string {
  switch (g.level) {
    case 'server':
    case 'database':
      return '';
    case 'schema':
      return ` ON SCHEMA::${q(g.schema ?? 'dbo')}`;
    default:
      return ` ON OBJECT::${mssqlQualify({ schema: g.schema, name: g.object ?? '' })}`;
  }
}

export function mssqlPrivilegeChanges(
  user: Account,
  before: PrivilegeGrant[],
  after: PrivilegeGrant[],
): string[] {
  const d = diffPrivileges(before, after);
  const run = (b: GrantBatch, build: (privs: string, on: string, to: string) => string) => {
    const g = b.target;
    const privs = b.privileges
      .map((p) => privilegeName(p) + (g.level === 'column' ? ` (${q(g.column ?? '')})` : ''))
      .join(', ');
    if (g.level === 'server') return inDatabase('master', build(privs, '', q(user.name)));
    if (!g.database)
      throw new DriverError({ message: 'Choose a database for this grant.', code: 'VALIDATION' });
    const dbUser = user.databaseUsers?.find((m) => m.database === g.database)?.user;
    return inDatabase(g.database, build(privs, onClause(g), q(dbUser ?? user.name)));
  };
  // Grants made by the account itself go with it; without CASCADE the server refuses.
  const hadOption = new Set(before.filter((g) => g.grantOption).map(grantTarget));
  return [
    ...d.revoke.map((b) =>
      run(
        b,
        (p, on, who) =>
          `REVOKE ${p}${on} FROM ${who}${hadOption.has(grantTarget(b.target)) ? ' CASCADE' : ''}`,
      ),
    ),
    ...d.revokeGrantOption.map((b) =>
      run(b, (p, on, who) => `REVOKE GRANT OPTION FOR ${p}${on} FROM ${who} CASCADE`),
    ),
    ...d.grant.map((b) =>
      run(
        b,
        (p, on, who) => `GRANT ${p}${on} TO ${who}${b.grantOption ? ' WITH GRANT OPTION' : ''}`,
      ),
    ),
  ];
}

const splitRoles = (v: unknown) =>
  String(v ?? '')
    .split('\n')
    .filter(Boolean);

export async function mssqlGetUser(s: MssqlSession, key: { name: string }): Promise<UserDef> {
  const [r] = await s.rows<Row>(
    `SELECT p.is_disabled, p.default_database_name AS db,
            (SELECT STRING_AGG(CAST(r.name AS nvarchar(max)), NCHAR(10)) WITHIN GROUP (ORDER BY r.name)
               FROM sys.server_role_members m
               JOIN sys.server_principals r ON r.principal_id = m.role_principal_id
              WHERE m.member_principal_id = p.principal_id) AS roles
       FROM sys.server_principals p WHERE p.name = @p1 AND p.type IN ('S', 'U', 'G')`,
    [key.name],
  );
  if (!r) throw new DriverError({ message: `Login ${key.name} was not found`, code: 'NOT_FOUND' });
  return {
    name: key.name,
    locked: Boolean(r.is_disabled),
    defaultDatabase: r.db == null ? undefined : String(r.db),
    memberOf: splitRoles(r.roles),
    databaseUsers: await databaseUsers(s, key.name),
  };
}

/** The login's user in every database this session can open. */
async function databaseUsers(s: MssqlSession, login: string) {
  const dbs = await s.rows<{ name: string }>(
    'SELECT name FROM sys.databases WHERE state = 0 AND HAS_DBACCESS(name) = 1 ORDER BY name',
  );
  const out: NonNullable<UserDef['databaseUsers']> = [];
  for (const { name } of dbs) {
    const c = `${q(name)}.sys`;
    const [u] = await s.rows<Row>(
      `SELECT u.name,
              (SELECT STRING_AGG(CAST(r.name AS nvarchar(max)), NCHAR(10)) WITHIN GROUP (ORDER BY r.name)
                 FROM ${c}.database_role_members m
                 JOIN ${c}.database_principals r ON r.principal_id = m.role_principal_id
                WHERE m.member_principal_id = u.principal_id) AS roles
         FROM ${c}.database_principals u WHERE u.sid = SUSER_SID(@p1)`,
      [login],
    );
    if (u) out.push({ database: name, user: String(u.name), roles: splitRoles(u.roles) });
  }
  return out;
}

const ROUTINES: Record<string, 'function' | 'procedure'> = {
  P: 'procedure',
  PC: 'procedure',
  X: 'procedure',
  FN: 'function',
  IF: 'function',
  TF: 'function',
  FS: 'function',
  FT: 'function',
};

/** Explicit GRANTs. Role membership is in getUser; DENY entries are not shown or changed. */
export async function mssqlListPrivileges(
  s: MssqlSession,
  key: { name: string },
): Promise<PrivilegeGrant[]> {
  const server = await s.rows<Row>(
    `SELECT p.permission_name AS p, p.state FROM sys.server_permissions p
       JOIN sys.server_principals l ON l.principal_id = p.grantee_principal_id
      WHERE l.name = @p1 AND p.class = 100 AND p.state IN ('G', 'W') ORDER BY 1`,
    [key.name],
  );
  const grant = (r: Row) => ({ privilege: String(r.p), grantOption: r.state === 'W' });
  const out: PrivilegeGrant[] = server.map((r) => ({ level: 'server' as const, ...grant(r) }));
  for (const { database, user } of await databaseUsers(s, key.name)) {
    const c = `${q(database)}.sys`;
    const rows = await s.rows<Row>(
      `SELECT p.class, p.permission_name AS p, p.state, RTRIM(o.type) AS type, o.name AS obj,
              COALESCE(sc.name, os.name) AS sch, col.name AS col
         FROM ${c}.database_permissions p
         JOIN ${c}.database_principals u ON u.principal_id = p.grantee_principal_id
         LEFT JOIN ${c}.schemas sc ON p.class = 3 AND sc.schema_id = p.major_id
         LEFT JOIN ${c}.all_objects o ON p.class = 1 AND o.object_id = p.major_id
         LEFT JOIN ${c}.schemas os ON os.schema_id = o.schema_id
         LEFT JOIN ${c}.all_columns col
           ON p.class = 1 AND p.minor_id > 0 AND col.object_id = p.major_id AND col.column_id = p.minor_id
        WHERE u.name = @p1 AND p.class IN (0, 1, 3) AND p.state IN ('G', 'W')
        ORDER BY p.class, sch, obj, col, p`,
      [user],
    );
    for (const r of rows) {
      const type = String(r.type ?? '');
      const level: PrivilegeLevel =
        r.class === 0
          ? 'database'
          : r.class === 3
            ? 'schema'
            : r.col != null
              ? 'column'
              : type === 'SO'
                ? 'sequence'
                : ROUTINES[type]
                  ? 'routine'
                  : 'table';
      out.push({
        level,
        database,
        ...(r.sch != null ? { schema: String(r.sch) } : {}),
        ...(r.obj != null ? { object: String(r.obj) } : {}),
        ...(level === 'column' ? { column: String(r.col) } : {}),
        ...(level === 'routine' ? { routineKind: ROUTINES[type] } : {}),
        ...grant(r),
      });
    }
  }
  return out;
}

/** CREATE LOGIN and its memberships; the password cannot be read back. */
export async function mssqlUserDdl(s: MssqlSession, name: string): Promise<string[]> {
  const u = await mssqlGetUser(s, { name });
  return mssqlSaveUser({ ...u, password: '<password>' });
}
