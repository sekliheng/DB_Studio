import { significant, tokenize } from '@dbstudio/sql-tools';
import { DriverError } from '../common/errors.js';
import { joinStatements } from '../common/sql.js';
import type { ObjectDefinition, ObjectRef, RoutineParam, SequenceDef } from '../types.js';
import { oracleMetadataDdl, owner, prepareMetadata } from './metadata.js';
import { oracleSequenceSql } from './objects.js';
import type { OracleSession } from './session.js';
import { oracleUserDdl } from './users.js';

const OWNER = `NVL(:1, SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA'))`;
const notFound = (ref: ObjectRef) =>
  new DriverError({ message: `${ref.type} ${ref.name} was not found.`, code: 'NOT_FOUND' });

/** `FUNCTION f (a IN NUMBER) RETURN NUMBER IS body` → parts. */
export function splitPlsql(text: string): { params: string; returns?: string; body: string } {
  const toks = significant(tokenize(text, 'oracle'));
  let depth = 0;
  let open = -1;
  let close = -1;
  let ret = -1;
  let as = -1;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.text === '(') {
      if (depth === 0 && open < 0 && ret < 0) open = i;
      depth++;
    } else if (t.text === ')') {
      depth--;
      if (depth === 0 && close < 0 && open >= 0) close = i;
    } else if (depth === 0 && t.type === 'word') {
      const w = t.text.toUpperCase();
      if (w === 'RETURN' && ret < 0 && i > 1) ret = i;
      else if ((w === 'IS' || w === 'AS') && i > 1) {
        as = i;
        break;
      }
    }
  }
  if (as < 0) return { params: '', body: text.trim() };
  const params =
    open >= 0 && close > open && (ret < 0 || close < ret)
      ? text.slice(toks[open]!.end, toks[close]!.start)
      : '';
  const returns = ret >= 0 ? text.slice(toks[ret]!.end, toks[as]!.start).trim() : undefined;
  return { params: params.trim(), returns, body: text.slice(toks[as]!.end).trim() };
}

/** `p_id IN NUMBER DEFAULT 1, p_out OUT VARCHAR2` → parameters. */
export function parsePlsqlParams(text: string): RoutineParam[] {
  if (!text.trim()) return [];
  return text
    .split(/,(?![^(]*\))/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m =
        /^(\S+)\s+(?:(IN\s+OUT|IN|OUT)\s+)?(?:NOCOPY\s+)?([\s\S]+?)(?:\s+(?:DEFAULT|:=)\s+([\s\S]+))?$/i.exec(
          p,
        );
      if (!m) return { name: p, dataType: '' };
      const mode = m[2]?.toUpperCase().replace(/\s+/g, ' ');
      return {
        name: m[1]!,
        dataType: m[3]!.trim(),
        ...(mode === 'OUT'
          ? { mode: 'OUT' as const }
          : mode === 'IN OUT'
            ? { mode: 'INOUT' as const }
            : {}),
        ...(m[4] ? { defaultValue: m[4].trim() } : {}),
      };
    });
}

async function source(s: OracleSession, ref: ObjectRef, type: string): Promise<string> {
  const rows = await s.rows<{ TEXT: string }>(
    `SELECT text FROM all_source WHERE owner = ${OWNER} AND name = :2 AND type = :3 ORDER BY line`,
    [owner(ref), ref.name, type],
  );
  if (!rows.length) throw notFound(ref);
  return rows.map((r) => r.TEXT).join('');
}

export async function oracleSequence(s: OracleSession, ref: ObjectRef): Promise<SequenceDef> {
  const [r] = await s.rows<Record<string, unknown>>(
    `SELECT TO_CHAR(min_value) AS minv, TO_CHAR(max_value) AS maxv, TO_CHAR(increment_by) AS incr,
            cycle_flag, TO_CHAR(cache_size) AS cache, TO_CHAR(last_number) AS last
       FROM all_sequences WHERE sequence_owner = ${OWNER} AND sequence_name = :2`,
    [owner(ref), ref.name],
  );
  if (!r) throw notFound(ref);
  return {
    ...(ref.schema ? { schema: ref.schema } : {}),
    name: ref.name,
    start: String(r.LAST),
    increment: String(r.INCR),
    minValue: String(r.MINV),
    // The default maximum (28 nines) is shown as "no maximum".
    maxValue: String(r.MAXV).length >= 28 ? undefined : String(r.MAXV),
    cycle: r.CYCLE_FLAG === 'Y',
    cache: String(r.CACHE),
  };
}

export async function oracleDefinition(
  s: OracleSession,
  ref: ObjectRef,
): Promise<ObjectDefinition> {
  const base = { ...(ref.schema ? { schema: ref.schema } : {}), name: ref.name };
  switch (ref.type) {
    case 'view': {
      const [r] = await s.rows<{ TEXT: string }>(
        `SELECT text FROM all_views WHERE owner = ${OWNER} AND view_name = :2`,
        [owner(ref), ref.name],
      );
      if (!r) throw notFound(ref);
      const check = /\s+WITH\s+CHECK\s+OPTION\s*$/i.test(r.TEXT);
      return {
        type: 'view',
        view: {
          ...base,
          definition: r.TEXT.replace(/\s+WITH\s+CHECK\s+OPTION\s*$/i, '').trim(),
          ...(check ? { checkOption: 'CASCADED' as const } : {}),
        },
      };
    }
    case 'materializedView': {
      const [r] = await s.rows<{ QUERY: string }>(
        `SELECT query FROM all_mviews WHERE owner = ${OWNER} AND mview_name = :2`,
        [owner(ref), ref.name],
      );
      if (!r) throw notFound(ref);
      return {
        type: 'materializedView',
        view: { ...base, definition: r.QUERY.trim(), materialized: true },
      };
    }
    case 'function':
    case 'procedure': {
      const m = splitPlsql(await source(s, ref, ref.type.toUpperCase()));
      return {
        type: ref.type,
        routine: {
          ...base,
          kind: ref.type,
          params: parsePlsqlParams(m.params),
          ...(m.returns ? { returns: m.returns } : {}),
          body: m.body,
        },
      };
    }
    case 'trigger': {
      const [r] = await s.rows<Record<string, unknown>>(
        `SELECT trigger_type, triggering_event, table_owner, table_name, when_clause, description, trigger_body
           FROM all_triggers WHERE owner = ${OWNER} AND trigger_name = :2`,
        [owner(ref), ref.name],
      );
      if (!r) throw notFound(ref);
      const type = String(r.TRIGGER_TYPE);
      const desc = String(r.DESCRIPTION ?? '');
      const of = /UPDATE\s+OF\s+([\s\S]+?)\s+ON\s/i.exec(desc)?.[1];
      return {
        type: 'trigger',
        trigger: {
          ...base,
          table: String(r.TABLE_NAME ?? ''),
          timing: type.startsWith('INSTEAD')
            ? 'INSTEAD OF'
            : type.startsWith('AFTER')
              ? 'AFTER'
              : 'BEFORE',
          events: String(r.TRIGGERING_EVENT)
            .split(/\s+OR\s+/)
            .map((e) => e.trim()) as ('INSERT' | 'UPDATE' | 'DELETE')[],
          ...(of ? { updateColumns: of.split(/\s*,\s*/).map((c) => c.replace(/^"|"$/g, '')) } : {}),
          forEach: /EACH ROW/.test(type) ? 'ROW' : 'STATEMENT',
          ...(r.WHEN_CLAUSE ? { when: String(r.WHEN_CLAUSE).trim() } : {}),
          body: String(r.TRIGGER_BODY ?? '').trim(),
        },
      };
    }
    case 'sequence':
      return { type: 'sequence', sequence: await oracleSequence(s, ref) };
    default:
      throw new DriverError({
        message: `Oracle has no editable ${ref.type} definition here.`,
        code: 'NOT_SUPPORTED',
      });
  }
}

const METADATA_TYPE: Partial<Record<ObjectRef['type'], string>> = {
  table: 'TABLE',
  view: 'VIEW',
  materializedView: 'MATERIALIZED_VIEW',
  function: 'FUNCTION',
  procedure: 'PROCEDURE',
  package: 'PACKAGE',
  trigger: 'TRIGGER',
  index: 'INDEX',
  synonym: 'SYNONYM',
};

export async function oracleGetDDL(s: OracleSession, ref: ObjectRef): Promise<string> {
  if (ref.type === 'sequence')
    return joinStatements(oracleSequenceSql(await oracleSequence(s, ref)));
  if (ref.type === 'user' || ref.type === 'role')
    return joinStatements(await oracleUserDdl(s, ref.name));
  const kind = METADATA_TYPE[ref.type];
  if (!kind) throw new DriverError({ message: `No DDL for ${ref.type}.`, code: 'NOT_SUPPORTED' });
  await prepareMetadata(s);
  try {
    return await oracleMetadataDdl(s, ref, kind);
  } catch (err) {
    if ((err as { code?: string }).code === 'ORA-31603') throw notFound(ref);
    throw err;
  }
}
