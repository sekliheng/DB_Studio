import { NotSupportedError } from '../common/errors.js';
import type {
  DdlGenerator,
  ObjectRef,
  RoutineDef,
  SequenceDef,
  TriggerDesign,
  ViewDef,
} from '../types.js';
import { oracleQualify, oracleQuoteIdent } from './ddl.js';

const moved = (replace: ObjectRef | undefined, v: { name: string; schema?: string }) =>
  replace && (replace.name !== v.name || (replace.schema ?? '') !== (v.schema ?? ''))
    ? replace
    : undefined;
const strip = (s: string) => s.trim().replace(/;\s*$/, '');

export function oracleCreateView(v: ViewDef, opts: { replace?: ObjectRef } = {}): string[] {
  const old = moved(opts.replace, v);
  if (v.materialized) {
    const drop = opts.replace ? [`DROP MATERIALIZED VIEW ${oracleQualify(opts.replace)}`] : [];
    return [...drop, `CREATE MATERIALIZED VIEW ${oracleQualify(v)} AS\n${strip(v.definition)}`];
  }
  const check = v.checkOption && v.checkOption !== 'NONE' ? '\nWITH CHECK OPTION' : '';
  return [
    ...(old ? [`DROP VIEW ${oracleQualify(old)}`] : []),
    `CREATE OR REPLACE VIEW ${oracleQualify(v)} AS\n${strip(v.definition)}${check}`,
  ];
}

function params(r: RoutineDef): string {
  if (!r.params.length) return '';
  return ` (${r.params
    .map((p) => {
      const mode = p.mode === 'OUT' ? ' OUT' : p.mode === 'INOUT' ? ' IN OUT' : '';
      return `${p.name}${mode} ${p.dataType}${p.defaultValue ? ` DEFAULT ${p.defaultValue}` : ''}`;
    })
    .join(', ')})`;
}

/** Bodies are PL/SQL: declarations, then BEGIN … END; (kept as written). */
export function oracleCreateRoutine(r: RoutineDef, opts: { replace?: ObjectRef } = {}): string[] {
  const old = moved(opts.replace, r);
  const kind = r.kind === 'function' ? 'FUNCTION' : 'PROCEDURE';
  let body = r.body.trim();
  if (!body.endsWith(';')) body += ';';
  const ret = r.kind === 'function' ? ` RETURN ${r.returns?.trim() || 'NUMBER'}` : '';
  return [
    ...(old ? [`DROP ${kind} ${oracleQualify(old)}`] : []),
    `CREATE OR REPLACE ${kind} ${oracleQualify(r)}${params(r)}${ret} AS\n${body}`,
  ];
}

export function oracleCreateTrigger(
  t: TriggerDesign,
  opts: { replace?: ObjectRef } = {},
): string[] {
  const old = moved(opts.replace, t);
  const events = t.events
    .filter((e) => e !== 'TRUNCATE')
    .map((e) =>
      e === 'UPDATE' && t.updateColumns?.length
        ? `UPDATE OF ${t.updateColumns.map(oracleQuoteIdent).join(', ')}`
        : e,
    )
    .join(' OR ');
  let body = t.body.trim();
  if (!/^(BEGIN|DECLARE|COMPOUND)\b/i.test(body))
    body = `BEGIN\n  ${body.replace(/\n/g, '\n  ')}\nEND;`;
  if (!body.endsWith(';')) body += ';';
  const each = t.forEach === 'ROW' ? '\nFOR EACH ROW' : '';
  const when =
    t.when?.trim() && t.forEach === 'ROW'
      ? `\nWHEN (${t.when.trim().replace(/^\((.*)\)$/s, '$1')})`
      : '';
  return [
    ...(old ? [`DROP TRIGGER ${oracleQualify(old)}`] : []),
    `CREATE OR REPLACE TRIGGER ${oracleQualify(t)}\n${t.timing} ${events || 'INSERT'} ON ${oracleQualify({ schema: t.schema, name: t.table })}${each}${when}\n${body}`,
  ];
}

function seqOptions(q: SequenceDef): string[] {
  const o: string[] = [];
  if (q.increment) o.push(`INCREMENT BY ${q.increment}`);
  o.push(q.minValue ? `MINVALUE ${q.minValue}` : 'NOMINVALUE');
  o.push(q.maxValue ? `MAXVALUE ${q.maxValue}` : 'NOMAXVALUE');
  o.push(q.cycle ? 'CYCLE' : 'NOCYCLE');
  o.push(
    q.cache === '0' || q.cache === '1' ? 'NOCACHE' : q.cache ? `CACHE ${q.cache}` : 'CACHE 20',
  );
  return o;
}

export function oracleSequenceSql(q: SequenceDef): string[] {
  return [
    `CREATE SEQUENCE ${oracleQualify(q)}${q.start ? ` START WITH ${q.start}` : ''}\n  ${seqOptions(q).join('\n  ')}`,
  ];
}

export function oracleSaveSequence(q: SequenceDef, before?: SequenceDef): string[] {
  if (!before) return oracleSequenceSql(q);
  const out: string[] = [];
  if (before.name !== q.name)
    out.push(`RENAME ${oracleQuoteIdent(before.name)} TO ${oracleQuoteIdent(q.name)}`);
  const restart = q.start && q.start !== before.start ? [`RESTART START WITH ${q.start}`] : [];
  out.push(`ALTER SEQUENCE ${oracleQualify(q)}\n  ${[...restart, ...seqOptions(q)].join('\n  ')}`);
  return out;
}

const unsupported = (what: string) => () => {
  throw new NotSupportedError(what, 'Oracle');
};

export const oracleUnsupported: Pick<
  DdlGenerator,
  'buildCreateEvent' | 'buildSaveUser' | 'buildPrivilegeChanges'
> = {
  buildCreateEvent: unsupported('Events (use DBMS_SCHEDULER jobs)'),
  buildSaveUser: unsupported('User management'),
  buildPrivilegeChanges: unsupported('Privilege management'),
};
