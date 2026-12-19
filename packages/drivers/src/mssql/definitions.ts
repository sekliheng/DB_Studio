import { significant, tokenize, type Token } from '@dbstudio/sql-tools';
import { joinStatements } from '../common/sql.js';
import { DriverError } from '../common/errors.js';
import type { ObjectDefinition, ObjectRef, RoutineParam, SequenceDef } from '../types.js';
import { mssqlDdl, mssqlQualify } from './ddl.js';
import { mssqlModuleText, mssqlObjectId, mssqlTableStructure, sys } from './metadata.js';
import { mssqlSequenceSql } from './objects.js';
import type { MssqlSession } from './session.js';
import { mssqlUserDdl } from './users.js';

/** Significant tokens with their paren depth. */
function tokens(text: string): (Token & { depth: number })[] {
  let depth = 0;
  return significant(tokenize(text, 'mssql')).map((t) => {
    if (t.text === ')') depth--;
    const out = { ...t, depth };
    if (t.text === '(') depth++;
    return out;
  });
}

const isWord = (t: Token | undefined, ...words: string[]) =>
  t?.type === 'word' && words.includes(t.text.toUpperCase());

/** Index of the first top-level AS that starts the body (after `from`). */
function bodyAs(toks: (Token & { depth: number })[], from: number): number {
  for (let i = from; i < toks.length; i++) {
    const t = toks[i]!;
    // `@param AS type` is a parameter's optional AS: skip it.
    if (t.depth === 0 && isWord(t, 'AS') && toks[i - 1]?.type !== 'param') return i;
  }
  return -1;
}

export interface ModuleHeader {
  /** Text between the object name and RETURNS/WITH/AS (routine parameters). */
  params: string;
  returns?: string;
  body: string;
  /** Text of the header from the object name to AS (trigger timing and events). */
  head: string;
}

/** Split `CREATE [OR ALTER] VIEW|PROC|FUNCTION|TRIGGER name … AS body`. */
export function splitModule(text: string): ModuleHeader {
  const toks = tokens(text);
  let i = toks.findIndex((t) => isWord(t, 'VIEW', 'PROC', 'PROCEDURE', 'FUNCTION', 'TRIGGER'));
  if (i < 0) return { params: '', body: text.trim(), head: '' };
  // Skip the (possibly schema-qualified) name.
  i++;
  while (toks[i + 1]?.text === '.') i += 2;
  const nameEnd = toks[i]?.end ?? 0;
  const as = bodyAs(toks, i + 1);
  if (as < 0) return { params: '', body: text.slice(nameEnd).trim(), head: '' };
  const ret = toks.findIndex((t, k) => k > i && k < as && t.depth === 0 && isWord(t, 'RETURNS'));
  const withAt = toks.findIndex(
    (t, k) => k > (ret >= 0 ? ret : i) && k < as && t.depth === 0 && isWord(t, 'WITH'),
  );
  const paramsEnd =
    ret >= 0 ? toks[ret]!.start : withAt >= 0 ? toks[withAt]!.start : toks[as]!.start;
  let returns: string | undefined;
  if (ret >= 0)
    returns = text
      .slice(toks[ret]!.end, withAt >= 0 ? toks[withAt]!.start : toks[as]!.start)
      .trim();
  let params = text.slice(nameEnd, paramsEnd).trim();
  if (params.startsWith('(') && params.endsWith(')')) params = params.slice(1, -1).trim();
  return {
    params,
    returns,
    head: text.slice(nameEnd, toks[as]!.start).trim(),
    body: text.slice(toks[as]!.end).trim(),
  };
}

/** `@id INT = 5 OUTPUT, @name NVARCHAR(50)` → structured parameters. */
export function parseParams(text: string): RoutineParam[] {
  if (!text.trim()) return [];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (const t of tokenize(text, 'mssql')) {
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    else if (t.text === ',' && depth === 0) {
      parts.push(text.slice(start, t.start));
      start = t.end;
    }
  }
  parts.push(text.slice(start));
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m =
        /^@(\S+)\s+(?:AS\s+)?([\s\S]+?)(?:\s*=\s*([\s\S]+?))?(?:\s+(OUT|OUTPUT))?(?:\s+READONLY)?$/i.exec(
          p,
        );
      if (!m) return { name: p.replace(/^@/, ''), dataType: '' };
      return {
        name: m[1]!,
        dataType: m[2]!.trim(),
        ...(m[3] ? { defaultValue: m[3].trim() } : {}),
        ...(m[4] ? { mode: 'OUT' as const } : {}),
      };
    });
}

export async function mssqlSequence(s: MssqlSession, ref: ObjectRef): Promise<SequenceDef> {
  const [r] = await s.rows<Record<string, unknown>>(
    `SELECT ty.name AS type_name, CAST(sq.start_value AS nvarchar(40)) AS start,
            CAST(sq.increment AS nvarchar(40)) AS incr, CAST(sq.minimum_value AS nvarchar(40)) AS minv,
            CAST(sq.maximum_value AS nvarchar(40)) AS maxv, sq.is_cycling, sq.is_cached, sq.cache_size,
            ty.max_length, sq.precision, sq.scale
       FROM ${sys(ref.database)}.sequences sq
       JOIN ${sys(ref.database)}.schemas sc ON sc.schema_id = sq.schema_id
       JOIN ${sys(ref.database)}.types ty ON ty.user_type_id = sq.user_type_id
      WHERE sc.name = @p1 AND sq.name = @p2`,
    [ref.schema ?? 'dbo', ref.name],
  );
  if (!r)
    throw new DriverError({ message: `Sequence ${ref.name} was not found.`, code: 'NOT_FOUND' });
  const t = String(r.type_name);
  return {
    ...(ref.database ? { database: ref.database } : {}),
    schema: ref.schema ?? 'dbo',
    name: ref.name,
    dataType: t === 'decimal' || t === 'numeric' ? `${t}(${String(r.precision)}, 0)` : t,
    start: String(r.start),
    increment: String(r.incr),
    minValue: String(r.minv),
    maxValue: String(r.maxv),
    cycle: Boolean(r.is_cycling),
    cache: r.is_cached ? (r.cache_size != null ? String(r.cache_size) : undefined) : '0',
  };
}

export async function mssqlDefinition(s: MssqlSession, ref: ObjectRef): Promise<ObjectDefinition> {
  const base = {
    ...(ref.database ? { database: ref.database } : {}),
    schema: ref.schema ?? 'dbo',
    name: ref.name,
  };
  if (ref.type === 'sequence') return { type: 'sequence', sequence: await mssqlSequence(s, ref) };
  const text = await mssqlModuleText(s, ref);
  const m = splitModule(text);
  switch (ref.type) {
    case 'view': {
      const check = /\s+WITH\s+CHECK\s+OPTION\s*;?\s*$/i.test(m.body);
      return {
        type: 'view',
        view: {
          ...base,
          definition: m.body.replace(/\s+WITH\s+CHECK\s+OPTION\s*;?\s*$/i, '').replace(/;\s*$/, ''),
          ...(check ? { checkOption: 'CASCADED' as const } : {}),
        },
      };
    }
    case 'function':
    case 'procedure':
      return {
        type: ref.type,
        routine: {
          ...base,
          kind: ref.type,
          params: parseParams(m.params),
          ...(m.returns ? { returns: m.returns } : {}),
          body: m.body,
        },
      };
    case 'trigger': {
      const [r] = await s.rows<{ tbl: string; tschema: string }>(
        `SELECT t.name AS tbl, sc.name AS tschema FROM ${sys(ref.database)}.triggers tr
           JOIN ${sys(ref.database)}.tables t ON t.object_id = tr.parent_id
           JOIN ${sys(ref.database)}.schemas sc ON sc.schema_id = t.schema_id
          WHERE tr.object_id = @p1`,
        [await mssqlObjectId(s, ref)],
      );
      const head = m.head.toUpperCase();
      const timing = /\bINSTEAD\s+OF\b/.test(head) ? ('INSTEAD OF' as const) : ('AFTER' as const);
      const after = /\b(?:AFTER|FOR|INSTEAD\s+OF)\s+([\s\S]*)$/.exec(head)?.[1] ?? '';
      const events = ['INSERT', 'UPDATE', 'DELETE'].filter((e) =>
        new RegExp(`\\b${e}\\b`).test(after),
      );
      return {
        type: 'trigger',
        trigger: {
          ...base,
          schema: r?.tschema ?? base.schema,
          table: r?.tbl ?? '',
          timing,
          events: events as ('INSERT' | 'UPDATE' | 'DELETE')[],
          forEach: 'STATEMENT',
          body: m.body,
        },
      };
    }
    default:
      throw new DriverError({
        message: `SQL Server has no editable ${ref.type} definition.`,
        code: 'NOT_SUPPORTED',
      });
  }
}

export async function mssqlGetDDL(s: MssqlSession, ref: ObjectRef): Promise<string> {
  switch (ref.type) {
    case 'user':
      return joinStatements(await mssqlUserDdl(s, ref.name));
    case 'table':
      return joinStatements(mssqlDdl.buildCreateTable(await mssqlTableStructure(s, ref)));
    case 'sequence':
      return joinStatements(mssqlSequenceSql(await mssqlSequence(s, ref)));
    case 'synonym': {
      const [r] = await s.rows<{ base: string }>(
        `SELECT sn.base_object_name AS base FROM ${sys(ref.database)}.synonyms sn
           JOIN ${sys(ref.database)}.schemas sc ON sc.schema_id = sn.schema_id
          WHERE sc.name = @p1 AND sn.name = @p2`,
        [ref.schema ?? 'dbo', ref.name],
      );
      if (!r)
        throw new DriverError({ message: `Synonym ${ref.name} was not found.`, code: 'NOT_FOUND' });
      return `CREATE SYNONYM ${mssqlQualify(ref)} FOR ${r.base};`;
    }
    case 'index': {
      if (!ref.parent)
        throw new DriverError({ message: 'The index table is unknown.', code: 'NOT_FOUND' });
      const t = await mssqlTableStructure(s, { ...ref, name: ref.parent });
      const ix = t.indexes.find((i) => i.name === ref.name);
      if (!ix)
        throw new DriverError({ message: `Index ${ref.name} was not found.`, code: 'NOT_FOUND' });
      return joinStatements(mssqlDdl.buildCreateIndex(t, ix));
    }
    default:
      return `${await mssqlModuleText(s, ref)}`;
  }
}
