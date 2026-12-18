import { DriverError, NotSupportedError } from '../common/errors.js';
import type {
  EventDef,
  ObjectDefinition,
  ObjectRef,
  PrivilegeCatalog,
  PrivilegeGrant,
  RoutineDef,
  UserDef,
} from '@dbstudio/shared';
import type { MysqlSession } from './session.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null || v === '' ? undefined : String(v));
const num = (v: unknown) => (v == null || v === '' ? undefined : Number(v));

function notFound(ref: ObjectRef): never {
  throw new DriverError({ message: `${ref.type} ${ref.name} was not found`, code: 'NOT_FOUND' });
}

export const MYSQL_PRIVILEGES: PrivilegeCatalog = {
  server: [
    'SELECT',
    'INSERT',
    'UPDATE',
    'DELETE',
    'CREATE',
    'DROP',
    'RELOAD',
    'SHUTDOWN',
    'PROCESS',
    'FILE',
    'REFERENCES',
    'INDEX',
    'ALTER',
    'SHOW DATABASES',
    'CREATE TEMPORARY TABLES',
    'LOCK TABLES',
    'EXECUTE',
    'REPLICATION SLAVE',
    'REPLICATION CLIENT',
    'CREATE VIEW',
    'SHOW VIEW',
    'CREATE ROUTINE',
    'ALTER ROUTINE',
    'CREATE USER',
    'EVENT',
    'TRIGGER',
    'CREATE TABLESPACE',
  ],
  database: [
    'SELECT',
    'INSERT',
    'UPDATE',
    'DELETE',
    'CREATE',
    'DROP',
    'REFERENCES',
    'INDEX',
    'ALTER',
    'CREATE TEMPORARY TABLES',
    'LOCK TABLES',
    'EXECUTE',
    'CREATE VIEW',
    'SHOW VIEW',
    'CREATE ROUTINE',
    'ALTER ROUTINE',
    'EVENT',
    'TRIGGER',
  ],
  table: [
    'SELECT',
    'INSERT',
    'UPDATE',
    'DELETE',
    'CREATE',
    'DROP',
    'REFERENCES',
    'INDEX',
    'ALTER',
    'CREATE VIEW',
    'SHOW VIEW',
    'TRIGGER',
  ],
  column: ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'],
  routine: ['EXECUTE', 'ALTER ROUTINE'],
};

export async function mysqlDefinition(s: MysqlSession, ref: ObjectRef): Promise<ObjectDefinition> {
  const db = ref.database;
  if (!db) throw new DriverError({ message: 'A database must be selected', code: 'NO_DATABASE' });
  switch (ref.type) {
    case 'view': {
      const [r] = await s.rows<Row>(
        `SELECT VIEW_DEFINITION AS def, CHECK_OPTION AS chk, SECURITY_TYPE AS sec
         FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
        [db, ref.name],
      );
      if (!r) notFound(ref);
      const create = await s.rows<Row>(
        `SHOW CREATE VIEW \`${db.replace(/`/g, '``')}\`.\`${ref.name.replace(/`/g, '``')}\``,
      );
      const algorithm = /ALGORITHM=(\w+)/.exec(String(create[0]?.['Create View'] ?? ''))?.[1];
      return {
        type: 'view',
        view: {
          database: db,
          name: ref.name,
          definition: String(r.def),
          checkOption: (str(r.chk) as 'LOCAL' | 'CASCADED' | undefined) ?? 'NONE',
          security: str(r.sec) as 'DEFINER' | 'INVOKER' | undefined,
          algorithm: algorithm as 'UNDEFINED' | 'MERGE' | 'TEMPTABLE' | undefined,
        },
      };
    }
    case 'function':
    case 'procedure': {
      const [r] = await s.rows<Row>(
        `SELECT ROUTINE_DEFINITION AS body, DTD_IDENTIFIER AS returns, IS_DETERMINISTIC AS det,
                SQL_DATA_ACCESS AS access, SECURITY_TYPE AS sec, ROUTINE_COMMENT AS comment
         FROM information_schema.ROUTINES
         WHERE ROUTINE_SCHEMA = ? AND ROUTINE_NAME = ? AND ROUTINE_TYPE = ?`,
        [db, ref.name, ref.type.toUpperCase()],
      );
      if (!r) notFound(ref);
      const params = await s.rows<Row>(
        `SELECT PARAMETER_MODE AS mode, PARAMETER_NAME AS name, DTD_IDENTIFIER AS type
         FROM information_schema.PARAMETERS
         WHERE SPECIFIC_SCHEMA = ? AND SPECIFIC_NAME = ? AND ROUTINE_TYPE = ? AND ORDINAL_POSITION > 0
         ORDER BY ORDINAL_POSITION`,
        [db, ref.name, ref.type.toUpperCase()],
      );
      const routine: RoutineDef = {
        database: db,
        kind: ref.type,
        name: ref.name,
        params: params.map((p) => ({
          mode:
            ref.type === 'procedure'
              ? ((str(p.mode) as 'IN' | 'OUT' | 'INOUT') ?? 'IN')
              : undefined,
          name: String(p.name),
          dataType: String(p.type),
        })),
        returns: ref.type === 'function' ? str(r.returns) : undefined,
        body: String(r.body ?? ''),
        deterministic: r.det === 'YES',
        dataAccess: str(r.access) as RoutineDef['dataAccess'],
        security: str(r.sec) as 'DEFINER' | 'INVOKER' | undefined,
        comment: str(r.comment),
      };
      return { type: ref.type, routine };
    }
    case 'trigger': {
      const [r] = await s.rows<Row>(
        `SELECT EVENT_OBJECT_TABLE AS tbl, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event,
                ACTION_STATEMENT AS body
         FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? AND TRIGGER_NAME = ?`,
        [db, ref.name],
      );
      if (!r) notFound(ref);
      return {
        type: 'trigger',
        trigger: {
          database: db,
          name: ref.name,
          table: String(r.tbl),
          timing: String(r.timing) as 'BEFORE' | 'AFTER',
          events: [String(r.event) as 'INSERT' | 'UPDATE' | 'DELETE'],
          forEach: 'ROW',
          body: String(r.body),
        },
      };
    }
    case 'event': {
      const [r] = await s.rows<Row>(
        `SELECT EVENT_DEFINITION AS body, EVENT_TYPE AS type, EXECUTE_AT AS at,
                INTERVAL_VALUE AS every, INTERVAL_FIELD AS unit, STARTS AS starts, ENDS AS ends,
                STATUS AS status, ON_COMPLETION AS completion, EVENT_COMMENT AS comment
         FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? AND EVENT_NAME = ?`,
        [db, ref.name],
      );
      if (!r) notFound(ref);
      const event: EventDef = {
        database: db,
        name: ref.name,
        schedule:
          r.type === 'ONE TIME'
            ? { kind: 'at', at: String(r.at) }
            : {
                kind: 'every',
                every: Number(r.every),
                unit: String(r.unit) as 'DAY',
                starts: str(r.starts),
                ends: str(r.ends),
              },
        preserve: r.completion === 'PRESERVE',
        enabled: r.status === 'ENABLED',
        body: String(r.body),
        comment: str(r.comment),
      };
      return { type: 'event', event };
    }
    case 'sequence': {
      // MariaDB: a sequence reads like a one-row table.
      const [r] = await s.rows<Row>(
        `SELECT start_value, minimum_value, maximum_value, increment, cache_size, cycle_option
         FROM \`${db.replace(/`/g, '``')}\`.\`${ref.name.replace(/`/g, '``')}\``,
      );
      if (!r) notFound(ref);
      return {
        type: 'sequence',
        sequence: {
          database: db,
          name: ref.name,
          start: str(r.start_value),
          minValue: str(r.minimum_value),
          maxValue: str(r.maximum_value),
          increment: str(r.increment),
          cache: str(r.cache_size),
          cycle: Number(r.cycle_option) === 1,
        },
      };
    }
    default:
      throw new NotSupportedError(`Definition of ${ref.type}`, 'mysql');
  }
}

export function splitAccount(name: string, host?: string): { name: string; host: string } {
  if (host !== undefined) return { name, host };
  const at = name.lastIndexOf('@');
  return at > 0 ? { name: name.slice(0, at), host: name.slice(at + 1) } : { name, host: '%' };
}

export async function mysqlGetUser(
  s: MysqlSession,
  key: { name: string; host?: string },
): Promise<UserDef> {
  const { name, host } = splitAccount(key.name, key.host);
  const [r] = await s.rows<Row>('SELECT * FROM mysql.user WHERE User = ? AND Host = ?', [
    name,
    host,
  ]);
  if (!r)
    throw new DriverError({ message: `User ${name}@${host} was not found`, code: 'NOT_FOUND' });
  return {
    name,
    host,
    locked: r.account_locked === 'Y',
    passwordExpired: r.password_expired === 'Y',
    maxQueriesPerHour: num(r.max_questions),
    maxUpdatesPerHour: num(r.max_updates),
    maxConnectionsPerHour: num(r.max_connections),
    maxUserConnections: num(r.max_user_connections),
  };
}

export async function mysqlListPrivileges(
  s: MysqlSession,
  key: { name: string; host?: string },
): Promise<PrivilegeGrant[]> {
  const { name, host } = splitAccount(key.name, key.host);
  const grantee = `'${name.replace(/'/g, "''")}'@'${host.replace(/'/g, "''")}'`;
  const yes = (v: unknown) => v === 'YES';
  const [global, schema, table, column, routines] = await Promise.all([
    s.rows<Row>(
      'SELECT PRIVILEGE_TYPE AS p, IS_GRANTABLE AS g FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ?',
      [grantee],
    ),
    s.rows<Row>(
      'SELECT TABLE_SCHEMA AS db, PRIVILEGE_TYPE AS p, IS_GRANTABLE AS g FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE = ?',
      [grantee],
    ),
    s.rows<Row>(
      'SELECT TABLE_SCHEMA AS db, TABLE_NAME AS t, PRIVILEGE_TYPE AS p, IS_GRANTABLE AS g FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE = ?',
      [grantee],
    ),
    s.rows<Row>(
      'SELECT TABLE_SCHEMA AS db, TABLE_NAME AS t, COLUMN_NAME AS c, PRIVILEGE_TYPE AS p, IS_GRANTABLE AS g FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE = ?',
      [grantee],
    ),
    s
      .rows<Row>(
        'SELECT Db AS db, Routine_name AS r, Routine_type AS k, Proc_priv AS p FROM mysql.procs_priv WHERE User = ? AND Host = ?',
        [name, host],
      )
      .catch(() => [] as Row[]),
  ]);
  const out: PrivilegeGrant[] = [];
  for (const r of global)
    if (r.p !== 'USAGE')
      out.push({ level: 'server', privilege: String(r.p), grantOption: yes(r.g) });
  for (const r of schema)
    out.push({
      level: 'database',
      database: String(r.db),
      privilege: String(r.p),
      grantOption: yes(r.g),
    });
  for (const r of table)
    out.push({
      level: 'table',
      database: String(r.db),
      object: String(r.t),
      privilege: String(r.p),
      grantOption: yes(r.g),
    });
  for (const r of column)
    out.push({
      level: 'column',
      database: String(r.db),
      object: String(r.t),
      column: String(r.c),
      privilege: String(r.p),
      grantOption: yes(r.g),
    });
  for (const r of routines) {
    const privs = String(r.p).split(',').filter(Boolean);
    const grant = privs.includes('Grant');
    for (const p of privs.filter((x) => x !== 'Grant'))
      out.push({
        level: 'routine',
        database: String(r.db),
        object: String(r.r),
        routineKind: String(r.k).toLowerCase() as 'function' | 'procedure',
        privilege: p === 'Alter Routine' ? 'ALTER ROUTINE' : p.toUpperCase(),
        grantOption: grant,
      });
  }
  return out;
}
