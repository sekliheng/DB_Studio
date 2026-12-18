import type {
  ObjectRef,
  PrivilegeGrant,
  RoutineDef,
  SequenceDef,
  TriggerDesign,
  UserDef,
  ViewDef,
} from '@dbstudio/shared';
import { diffPrivileges, dollarQuote, type GrantBatch } from '../common/privileges.js';
import { quoteLiteral } from '../common/sql.js';
import { pgQualify, pgQuoteIdent } from './ddl.js';

export function pgCreateView(v: ViewDef, opts: { replace?: ObjectRef } = {}): string[] {
  const out: string[] = [];
  const t = pgQualify(v);
  const body = v.definition.trim().replace(/;$/, '');
  const renamed = opts.replace && opts.replace.name !== v.name;
  if (v.materialized) {
    // Materialized views cannot be replaced in place.
    if (opts.replace) out.push(`DROP MATERIALIZED VIEW ${pgQualify(opts.replace)}`);
    out.push(`CREATE MATERIALIZED VIEW ${t} AS\n${body}\nWITH DATA`);
  } else {
    if (renamed) out.push(`DROP VIEW ${pgQualify(opts.replace!)}`);
    const check =
      v.checkOption && v.checkOption !== 'NONE' ? `\nWITH ${v.checkOption} CHECK OPTION` : '';
    const security = v.security === 'INVOKER' ? ' WITH (security_invoker = true)' : '';
    out.push(
      `${opts.replace && !renamed ? 'CREATE OR REPLACE' : 'CREATE'} VIEW ${t}${security} AS\n${body}${check}`,
    );
  }
  if (v.comment !== undefined && (v.comment || opts.replace))
    out.push(
      `COMMENT ON ${v.materialized ? 'MATERIALIZED VIEW' : 'VIEW'} ${t} IS ${v.comment ? quoteLiteral(v.comment) : 'NULL'}`,
    );
  return out;
}

/** Argument types that identify a routine (IN / INOUT / VARIADIC arguments). */
export function pgIdentityArgs(r: RoutineDef): string {
  return r.params
    .filter((p) => p.mode !== 'OUT')
    .map((p) => (p.mode === 'VARIADIC' ? `VARIADIC ${p.dataType}` : p.dataType))
    .join(', ');
}

export function pgCreateRoutine(r: RoutineDef, opts: { replace?: ObjectRef } = {}): string[] {
  const kw = r.kind === 'function' ? 'FUNCTION' : 'PROCEDURE';
  const out: string[] = [];
  const sig = pgIdentityArgs(r);
  // CREATE OR REPLACE keeps grants and dependents, but only for the same name and arguments.
  const sameIdentity =
    opts.replace && opts.replace.name === r.name && (opts.replace.signature ?? '') === sig;
  if (opts.replace && !sameIdentity)
    out.push(
      `DROP ${opts.replace.type === 'procedure' ? 'PROCEDURE' : 'FUNCTION'} ${pgQualify(opts.replace)}(${opts.replace.signature ?? ''})`,
    );
  const params = r.params
    .map((p) =>
      [
        p.mode && p.mode !== 'IN' ? p.mode : '',
        p.name ? pgQuoteIdent(p.name) : '',
        p.dataType,
        p.defaultValue ? `DEFAULT ${p.defaultValue}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    )
    .join(', ');
  const lines = [
    `${sameIdentity ? 'CREATE OR REPLACE' : 'CREATE'} ${kw} ${pgQualify(r)}(${params})`,
  ];
  if (r.kind === 'function') lines.push(`RETURNS ${r.returns ?? 'void'}`);
  lines.push(`LANGUAGE ${r.language ?? 'plpgsql'}`);
  if (r.kind === 'function' && r.volatility && r.volatility !== 'VOLATILE')
    lines.push(r.volatility);
  if (r.security === 'DEFINER') lines.push('SECURITY DEFINER');
  lines.push(`AS ${dollarQuote(r.body)}`);
  out.push(lines.join('\n'));
  if (r.comment !== undefined && (r.comment || opts.replace))
    out.push(
      `COMMENT ON ${kw} ${pgQualify(r)}(${sig}) IS ${r.comment ? quoteLiteral(r.comment) : 'NULL'}`,
    );
  return out;
}

export function pgCreateTrigger(t: TriggerDesign, opts: { replace?: ObjectRef } = {}): string[] {
  const table = pgQualify({ schema: t.schema, name: t.table });
  const fn = pgQualify({ schema: t.schema, name: t.functionName || `${t.name}_fn` });
  const out = [
    `CREATE OR REPLACE FUNCTION ${fn}()\nRETURNS trigger\nLANGUAGE ${t.language ?? 'plpgsql'}\nAS ${dollarQuote(t.body)}`,
  ];
  const renamed = opts.replace && (opts.replace.name !== t.name || opts.replace.parent !== t.table);
  if (renamed)
    out.push(
      `DROP TRIGGER ${pgQuoteIdent(opts.replace!.name)} ON ${pgQualify({ schema: opts.replace!.schema, name: opts.replace!.parent ?? t.table })}`,
    );
  const events = t.events
    .map((e) =>
      e === 'UPDATE' && t.updateColumns?.length
        ? `UPDATE OF ${t.updateColumns.map(pgQuoteIdent).join(', ')}`
        : e,
    )
    .join(' OR ');
  out.push(
    [
      `${opts.replace && !renamed ? 'CREATE OR REPLACE' : 'CREATE'} TRIGGER ${pgQuoteIdent(t.name)}`,
      `${t.timing} ${events} ON ${table}`,
      `FOR EACH ${t.forEach}`,
      ...(t.when?.trim() ? [`WHEN (${t.when.trim()})`] : []),
      `EXECUTE FUNCTION ${fn}()`,
    ].join('\n'),
  );
  return out;
}

export function pgSaveSequence(s: SequenceDef, before?: SequenceDef): string[] {
  const changed = (k: keyof SequenceDef) => !before || before[k] !== s[k];
  const o: string[] = [];
  if (s.dataType && changed('dataType')) o.push(`AS ${s.dataType}`);
  if (s.increment && changed('increment')) o.push(`INCREMENT BY ${s.increment}`);
  if (changed('minValue') && (s.minValue || before))
    o.push(s.minValue ? `MINVALUE ${s.minValue}` : 'NO MINVALUE');
  if (changed('maxValue') && (s.maxValue || before))
    o.push(s.maxValue ? `MAXVALUE ${s.maxValue}` : 'NO MAXVALUE');
  if (s.start && changed('start')) o.push(`START WITH ${s.start}`);
  if (s.cache && changed('cache')) o.push(`CACHE ${s.cache}`);
  if (changed('cycle') && (s.cycle || before)) o.push(s.cycle ? 'CYCLE' : 'NO CYCLE');
  if (changed('ownedBy') && (s.ownedBy || before)) {
    const [tbl, col] = (s.ownedBy ?? '').split('.');
    o.push(
      s.ownedBy && col
        ? `OWNED BY ${pgQualify({ schema: s.schema, name: tbl! })}.${pgQuoteIdent(col)}`
        : 'OWNED BY NONE',
    );
  }
  const out: string[] = [];
  if (!before) out.push(`CREATE SEQUENCE ${pgQualify(s)}${o.map((x) => ` ${x}`).join('')}`);
  else {
    if (before.name !== s.name)
      out.push(`ALTER SEQUENCE ${pgQualify(before)} RENAME TO ${pgQuoteIdent(s.name)}`);
    if (o.length) out.push(`ALTER SEQUENCE ${pgQualify(s)} ${o.join(' ')}`);
  }
  if (changed('comment') && (s.comment || before))
    out.push(
      `COMMENT ON SEQUENCE ${pgQualify(s)} IS ${s.comment ? quoteLiteral(s.comment) : 'NULL'}`,
    );
  return out;
}

const ROLE_FLAGS: [keyof UserDef, string, string, boolean][] = [
  ['login', 'LOGIN', 'NOLOGIN', false],
  ['superuser', 'SUPERUSER', 'NOSUPERUSER', false],
  ['createDb', 'CREATEDB', 'NOCREATEDB', false],
  ['createRole', 'CREATEROLE', 'NOCREATEROLE', false],
  ['inherit', 'INHERIT', 'NOINHERIT', true],
  ['replication', 'REPLICATION', 'NOREPLICATION', false],
  ['bypassRls', 'BYPASSRLS', 'NOBYPASSRLS', false],
];

export function pgSaveUser(u: UserDef, before?: UserDef): string[] {
  const role = pgQuoteIdent(u.name);
  const opts: string[] = [];
  for (const [k, on, off, dflt] of ROLE_FLAGS) {
    const v = (u[k] as boolean | undefined) ?? dflt;
    const was = before ? ((before[k] as boolean | undefined) ?? dflt) : dflt;
    if (!before ? v !== dflt : v !== was) opts.push(v ? on : off);
  }
  if (u.connectionLimit !== undefined && u.connectionLimit !== (before?.connectionLimit ?? -1))
    opts.push(`CONNECTION LIMIT ${u.connectionLimit}`);
  if (u.password) opts.push(`PASSWORD ${quoteLiteral(u.password)}`);
  if ((u.validUntil ?? '') !== (before?.validUntil ?? ''))
    opts.push(`VALID UNTIL ${quoteLiteral(u.validUntil || 'infinity')}`);

  const out: string[] = [];
  if (!before) out.push(`CREATE ROLE ${role}${opts.length ? ` WITH ${opts.join(' ')}` : ''}`);
  else {
    if (before.name !== u.name)
      out.push(`ALTER ROLE ${pgQuoteIdent(before.name)} RENAME TO ${role}`);
    if (opts.length) out.push(`ALTER ROLE ${role} WITH ${opts.join(' ')}`);
  }
  const was = new Set(before?.memberOf ?? []);
  const now = new Set(u.memberOf ?? []);
  for (const r of now) if (!was.has(r)) out.push(`GRANT ${pgQuoteIdent(r)} TO ${role}`);
  for (const r of was) if (!now.has(r)) out.push(`REVOKE ${pgQuoteIdent(r)} FROM ${role}`);
  return out;
}

function onClause(g: PrivilegeGrant): string {
  switch (g.level) {
    case 'database':
      return `DATABASE ${pgQuoteIdent(g.database ?? '')}`;
    case 'schema':
      return `SCHEMA ${pgQuoteIdent(g.schema ?? '')}`;
    case 'sequence':
      return `SEQUENCE ${pgQualify({ schema: g.schema, name: g.object ?? '' })}`;
    case 'routine':
      return `${g.routineKind === 'procedure' ? 'PROCEDURE' : 'FUNCTION'} ${pgQualify({ schema: g.schema, name: g.object ?? '' })}(${g.signature ?? ''})`;
    default:
      return `TABLE ${pgQualify({ schema: g.schema, name: g.object ?? '' })}`;
  }
}

const privList = (b: GrantBatch) =>
  b.privileges
    .map((p) => (b.target.level === 'column' ? `${p} (${pgQuoteIdent(b.target.column ?? '')})` : p))
    .join(', ');

export function pgPrivilegeChanges(
  user: { name: string },
  before: PrivilegeGrant[],
  after: PrivilegeGrant[],
): string[] {
  const d = diffPrivileges(before, after);
  const role = pgQuoteIdent(user.name);
  return [
    ...d.revoke.map((b) => `REVOKE ${privList(b)} ON ${onClause(b.target)} FROM ${role}`),
    ...d.revokeGrantOption.map(
      (b) => `REVOKE GRANT OPTION FOR ${privList(b)} ON ${onClause(b.target)} FROM ${role}`,
    ),
    ...d.grant.map(
      (b) =>
        `GRANT ${privList(b)} ON ${onClause(b.target)} TO ${role}${b.grantOption ? ' WITH GRANT OPTION' : ''}`,
    ),
  ];
}
