import { NotSupportedError } from '../common/errors.js';
import type {
  DdlGenerator,
  ObjectRef,
  RoutineDef,
  SequenceDef,
  TriggerDesign,
  ViewDef,
} from '../types.js';
import { mssqlQualify, nstr } from './ddl.js';

const moved = (replace: ObjectRef | undefined, v: { name: string; schema?: string }) =>
  replace && (replace.name !== v.name || (replace.schema ?? 'dbo') !== (v.schema ?? 'dbo'))
    ? replace
    : undefined;

const strip = (body: string) => body.trim().replace(/;\s*$/, '');

/** Views, routines and triggers use CREATE OR ALTER (SQL Server 2016 SP1+), keeping permissions. */
export function mssqlCreateView(v: ViewDef, opts: { replace?: ObjectRef } = {}): string[] {
  const old = moved(opts.replace, v);
  const check = v.checkOption && v.checkOption !== 'NONE' ? '\nWITH CHECK OPTION' : '';
  return [
    ...(old ? [`DROP VIEW ${mssqlQualify(old)}`] : []),
    `CREATE OR ALTER VIEW ${mssqlQualify(v)} AS\n${strip(v.definition)}${check}`,
  ];
}

function paramSql(r: RoutineDef): string {
  return r.params
    .map(
      (p) =>
        `@${p.name.replace(/^@/, '')} ${p.dataType}${p.defaultValue ? ` = ${p.defaultValue}` : ''}${p.mode === 'OUT' || p.mode === 'INOUT' ? ' OUTPUT' : ''}`,
    )
    .join(', ');
}

export function mssqlCreateRoutine(r: RoutineDef, opts: { replace?: ObjectRef } = {}): string[] {
  const old = moved(opts.replace, r);
  const drop = old
    ? [`DROP ${r.kind === 'function' ? 'FUNCTION' : 'PROCEDURE'} ${mssqlQualify(old)}`]
    : [];
  const body = r.body.trim();
  if (r.kind === 'procedure') {
    const params = paramSql(r);
    return [
      ...drop,
      `CREATE OR ALTER PROCEDURE ${mssqlQualify(r)}${params ? ` ${params}` : ''}\nAS\n${body}`,
    ];
  }
  return [
    ...drop,
    `CREATE OR ALTER FUNCTION ${mssqlQualify(r)} (${paramSql(r)})\nRETURNS ${r.returns?.trim() || 'INT'}\nAS\n${body}`,
  ];
}

export function mssqlCreateTrigger(t: TriggerDesign, opts: { replace?: ObjectRef } = {}): string[] {
  // A trigger moved to another table or renamed is dropped first.
  const old =
    opts.replace &&
    (opts.replace.name !== t.name || (opts.replace.parent && opts.replace.parent !== t.table))
      ? opts.replace
      : undefined;
  const events = t.events.filter((e) => e !== 'TRUNCATE').join(', ') || 'INSERT';
  const timing = t.timing === 'INSTEAD OF' ? 'INSTEAD OF' : 'AFTER';
  return [
    ...(old ? [`DROP TRIGGER ${mssqlQualify(old)}`] : []),
    `CREATE OR ALTER TRIGGER ${mssqlQualify(t)} ON ${mssqlQualify({ schema: t.schema, name: t.table })}\n${timing} ${events}\nAS\n${t.body.trim()}`,
  ];
}

function seqOptions(q: SequenceDef, alter: boolean): string[] {
  const o: string[] = [];
  if (q.start) o.push(`${alter ? 'RESTART WITH' : 'START WITH'} ${q.start}`);
  if (q.increment) o.push(`INCREMENT BY ${q.increment}`);
  o.push(q.minValue ? `MINVALUE ${q.minValue}` : 'NO MINVALUE');
  o.push(q.maxValue ? `MAXVALUE ${q.maxValue}` : 'NO MAXVALUE');
  o.push(q.cycle ? 'CYCLE' : 'NO CYCLE');
  if (q.cache === '0') o.push('NO CACHE');
  else if (q.cache) o.push(`CACHE ${q.cache}`);
  return o;
}

export function mssqlSequenceSql(q: SequenceDef): string[] {
  return [
    `CREATE SEQUENCE ${mssqlQualify(q)}${q.dataType ? ` AS ${q.dataType}` : ''}\n  ${seqOptions(q, false).join('\n  ')}`,
  ];
}

export function mssqlSaveSequence(q: SequenceDef, before?: SequenceDef): string[] {
  if (!before) return mssqlSequenceSql(q);
  if ((before.dataType ?? '') !== (q.dataType ?? ''))
    return [`DROP SEQUENCE ${mssqlQualify(before)}`, ...mssqlSequenceSql(q)];
  const out: string[] = [];
  if (before.name !== q.name)
    out.push(`EXEC sp_rename ${nstr(mssqlQualify(before))}, ${nstr(q.name)}`);
  const opts = seqOptions(q, true).filter(
    (o) => !(o.startsWith('RESTART') && q.start === before.start),
  );
  if (opts.length) out.push(`ALTER SEQUENCE ${mssqlQualify(q)}\n  ${opts.join('\n  ')}`);
  return out;
}

const unsupported = (what: string) => () => {
  throw new NotSupportedError(what, 'SQL Server');
};

export const mssqlUnsupported: Pick<
  DdlGenerator,
  'buildCreateEvent' | 'buildSaveUser' | 'buildPrivilegeChanges'
> = {
  buildCreateEvent: unsupported('Events (use SQL Server Agent jobs)'),
  buildSaveUser: unsupported('User management'),
  buildPrivilegeChanges: unsupported('Privilege management'),
};
