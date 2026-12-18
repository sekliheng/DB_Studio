import type {
  EventDef,
  ObjectRef,
  PrivilegeGrant,
  RoutineDef,
  SequenceDef,
  TriggerDesign,
  UserDef,
  ViewDef,
} from '@dbstudio/shared';
import { diffPrivileges, type GrantBatch } from '../common/privileges.js';
import { quoteLiteral } from '../common/sql.js';
import { qualify, quoteIdent } from './ddl.js';
import { mysqlString } from './dml.js';

/** `'name'@'host'` */
export const account = (u: { name: string; host?: string }) =>
  `${mysqlString(u.name)}@${mysqlString(u.host || '%')}`;

const renamedFrom = (replace: ObjectRef | undefined, name: string) =>
  replace && replace.name !== name ? replace : undefined;

export function mysqlCreateView(v: ViewDef, opts: { replace?: ObjectRef } = {}): string[] {
  const out: string[] = [];
  const old = renamedFrom(opts.replace, v.name);
  if (old) out.push(`DROP VIEW ${qualify(old)}`);
  const parts = [opts.replace && !old ? 'CREATE OR REPLACE' : 'CREATE'];
  if (v.algorithm && v.algorithm !== 'UNDEFINED') parts.push(`ALGORITHM=${v.algorithm}`);
  if (v.security) parts.push(`SQL SECURITY ${v.security}`);
  const check =
    v.checkOption && v.checkOption !== 'NONE' ? `\nWITH ${v.checkOption} CHECK OPTION` : '';
  out.push(
    `${parts.join(' ')} VIEW ${qualify(v)} AS\n${v.definition.trim().replace(/;$/, '')}${check}`,
  );
  return out;
}

export function mysqlCreateRoutine(r: RoutineDef, opts: { replace?: ObjectRef } = {}): string[] {
  const kw = r.kind === 'function' ? 'FUNCTION' : 'PROCEDURE';
  const out: string[] = [];
  // MySQL has no CREATE OR REPLACE for routines: drop the edited one first.
  if (opts.replace)
    out.push(
      `DROP ${opts.replace.type === 'function' ? 'FUNCTION' : 'PROCEDURE'} IF EXISTS ${qualify(opts.replace)}`,
    );
  const params = r.params
    .map(
      (p) =>
        `${r.kind === 'procedure' ? `${p.mode ?? 'IN'} ` : ''}${quoteIdent(p.name)} ${p.dataType}`,
    )
    .join(', ');
  const lines = [`CREATE ${kw} ${qualify(r)}(${params})`];
  if (r.kind === 'function') lines.push(`RETURNS ${r.returns ?? 'int'}`);
  if (r.deterministic !== undefined)
    lines.push(r.deterministic ? 'DETERMINISTIC' : 'NOT DETERMINISTIC');
  if (r.dataAccess) lines.push(r.dataAccess);
  if (r.security) lines.push(`SQL SECURITY ${r.security}`);
  if (r.comment) lines.push(`COMMENT ${quoteLiteral(r.comment)}`);
  lines.push(r.body.trim().replace(/;$/, ''));
  out.push(lines.join('\n'));
  return out;
}

export function mysqlCreateTriggerDesign(
  t: TriggerDesign,
  opts: { replace?: ObjectRef } = {},
): string[] {
  const out: string[] = [];
  if (opts.replace) out.push(`DROP TRIGGER IF EXISTS ${qualify(opts.replace)}`);
  out.push(
    `CREATE TRIGGER ${qualify(t)} ${t.timing} ${t.events[0]} ON ${qualify({ database: t.database, name: t.table })}\nFOR EACH ROW ${t.body.trim().replace(/;$/, '')}`,
  );
  return out;
}

/** Timestamps typed as dates become literals; anything else is used as an SQL expression. */
const when = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v.trim()) ? quoteLiteral(v.trim()) : v);

export function mysqlCreateEvent(e: EventDef, opts: { replace?: ObjectRef } = {}): string[] {
  const out: string[] = [];
  if (opts.replace) out.push(`DROP EVENT IF EXISTS ${qualify(opts.replace)}`);
  const s = e.schedule;
  const schedule =
    s.kind === 'at'
      ? `AT ${when(s.at)}`
      : `EVERY ${s.every} ${s.unit}${s.starts ? ` STARTS ${when(s.starts)}` : ''}${s.ends ? ` ENDS ${when(s.ends)}` : ''}`;
  out.push(
    [
      `CREATE EVENT ${qualify(e)}`,
      `ON SCHEDULE ${schedule}`,
      `ON COMPLETION ${e.preserve ? '' : 'NOT '}PRESERVE`,
      e.enabled ? 'ENABLE' : 'DISABLE',
      ...(e.comment ? [`COMMENT ${quoteLiteral(e.comment)}`] : []),
      `DO ${e.body.trim().replace(/;$/, '')}`,
    ].join('\n'),
  );
  return out;
}

function sequenceOptions(s: SequenceDef, before?: SequenceDef): string[] {
  const o: string[] = [];
  const changed = (k: keyof SequenceDef) => !before || before[k] !== s[k];
  if (s.increment && changed('increment')) o.push(`INCREMENT BY ${s.increment}`);
  if (changed('minValue')) o.push(s.minValue ? `MINVALUE ${s.minValue}` : 'NO MINVALUE');
  if (changed('maxValue')) o.push(s.maxValue ? `MAXVALUE ${s.maxValue}` : 'NO MAXVALUE');
  if (s.start && changed('start'))
    o.push(before ? `RESTART WITH ${s.start}` : `START WITH ${s.start}`);
  if (s.cache && changed('cache')) o.push(`CACHE ${s.cache}`);
  if (changed('cycle')) o.push(s.cycle ? 'CYCLE' : 'NOCYCLE');
  return before ? o : o.filter((x) => !/^NO (MIN|MAX)VALUE$/.test(x) && x !== 'NOCYCLE');
}

/** MariaDB sequences. */
export function mysqlSaveSequence(s: SequenceDef, before?: SequenceDef): string[] {
  if (!before)
    return [
      `CREATE SEQUENCE ${qualify(s)}${sequenceOptions(s)
        .map((x) => ` ${x}`)
        .join('')}`,
    ];
  const out: string[] = [];
  if (before.name !== s.name) out.push(`RENAME TABLE ${qualify(before)} TO ${qualify(s)}`);
  const opts = sequenceOptions(s, before);
  if (opts.length) out.push(`ALTER SEQUENCE ${qualify(s)} ${opts.join(' ')}`);
  return out;
}

const LIMITS: [keyof UserDef, string][] = [
  ['maxQueriesPerHour', 'MAX_QUERIES_PER_HOUR'],
  ['maxUpdatesPerHour', 'MAX_UPDATES_PER_HOUR'],
  ['maxConnectionsPerHour', 'MAX_CONNECTIONS_PER_HOUR'],
  ['maxUserConnections', 'MAX_USER_CONNECTIONS'],
];

export function mysqlSaveUser(u: UserDef, before?: UserDef): string[] {
  const limits = (b?: UserDef) =>
    LIMITS.filter(([k]) => u[k] !== undefined && (!b || b[k] !== u[k])).map(
      ([k, kw]) => `${kw} ${Number(u[k])}`,
    );
  if (!before) {
    let s = `CREATE USER ${account(u)}`;
    if (u.password) s += ` IDENTIFIED BY ${mysqlString(u.password)}`;
    const l = limits();
    if (l.length) s += ` WITH ${l.join(' ')}`;
    if (u.passwordExpired) s += ' PASSWORD EXPIRE';
    if (u.locked) s += ' ACCOUNT LOCK';
    return [s];
  }
  const out: string[] = [];
  if (before.name !== u.name || (before.host || '%') !== (u.host || '%'))
    out.push(`RENAME USER ${account(before)} TO ${account(u)}`);
  const acc = account(u);
  if (u.password) out.push(`ALTER USER ${acc} IDENTIFIED BY ${mysqlString(u.password)}`);
  const l = limits(before);
  if (l.length) out.push(`ALTER USER ${acc} WITH ${l.join(' ')}`);
  if (Boolean(before.locked) !== Boolean(u.locked))
    out.push(`ALTER USER ${acc} ACCOUNT ${u.locked ? 'LOCK' : 'UNLOCK'}`);
  if (u.passwordExpired && !before.passwordExpired) out.push(`ALTER USER ${acc} PASSWORD EXPIRE`);
  return out;
}

function onClause(g: PrivilegeGrant): string {
  switch (g.level) {
    case 'server':
      return '*.*';
    case 'database':
      return `${quoteIdent(g.database ?? '')}.*`;
    case 'routine':
      return `${g.routineKind === 'procedure' ? 'PROCEDURE' : 'FUNCTION'} ${qualify({ database: g.database, name: g.object ?? '' })}`;
    default:
      return qualify({ database: g.database, name: g.object ?? '' });
  }
}

const privList = (b: GrantBatch) =>
  b.privileges
    .map((p) => (b.target.level === 'column' ? `${p} (${quoteIdent(b.target.column ?? '')})` : p))
    .join(', ');

export function mysqlPrivilegeChanges(
  user: { name: string; host?: string },
  before: PrivilegeGrant[],
  after: PrivilegeGrant[],
): string[] {
  const d = diffPrivileges(before, after);
  const acc = account(user);
  return [
    ...d.revoke.map((b) => `REVOKE ${privList(b)} ON ${onClause(b.target)} FROM ${acc}`),
    ...d.revokeGrantOption.map((b) => `REVOKE GRANT OPTION ON ${onClause(b.target)} FROM ${acc}`),
    ...d.grant.map(
      (b) =>
        `GRANT ${privList(b)} ON ${onClause(b.target)} TO ${acc}${b.grantOption ? ' WITH GRANT OPTION' : ''}`,
    ),
  ];
}
