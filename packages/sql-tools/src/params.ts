import { tokenize, type Dialect } from './lexer.js';

export interface SqlParameter {
  /** Name for :name / @name, or "1", "2", … for ? and $n placeholders. */
  name: string;
  /** Offsets of every occurrence. */
  positions: { start: number; end: number }[];
}

/**
 * Find placeholders outside strings and comments: `:name`, `?`, `$1`. `@name` (SQL Server
 * variables) and `::casts` are not treated as parameters.
 */
export function findParameters(sql: string, dialect?: Dialect): SqlParameter[] {
  const byName = new Map<string, SqlParameter>();
  let positional = 0;
  for (const t of tokenize(sql, dialect)) {
    if (t.type !== 'param') continue;
    let name: string;
    if (t.text === '?') name = String(++positional);
    else if (t.text.startsWith('$')) name = t.text.slice(1);
    else name = t.text.slice(1);
    const p = byName.get(name) ?? { name, positions: [] };
    p.positions.push({ start: t.start, end: t.end });
    byName.set(name, p);
  }
  return [...byName.values()];
}

export type ParamValue =
  { kind: 'null' } | { kind: 'text'; value: string } | { kind: 'raw'; value: string };

export function sqlLiteral(v: ParamValue, dialect?: Dialect): string {
  if (v.kind === 'null') return 'NULL';
  if (v.kind === 'raw') return v.value;
  const mysql = dialect === 'mysql' || dialect === 'mariadb';
  const escaped = v.value.replaceAll("'", "''");
  return `'${mysql ? escaped.replaceAll('\\', '\\\\') : escaped}'`;
}

/** Replace placeholders with literals (the editor shows the final SQL in history). */
export function bindParameters(
  sql: string,
  values: Record<string, ParamValue>,
  dialect?: Dialect,
): string {
  const edits = findParameters(sql, dialect)
    .flatMap((p) => p.positions.map((pos) => ({ ...pos, name: p.name })))
    .sort((a, b) => b.start - a.start);
  let out = sql;
  for (const e of edits) {
    const v = values[e.name];
    if (!v) throw new Error(`No value for parameter ${e.name}`);
    out = out.slice(0, e.start) + sqlLiteral(v, dialect) + out.slice(e.end);
  }
  return out;
}
