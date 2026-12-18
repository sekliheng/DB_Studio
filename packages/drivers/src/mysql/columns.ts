import type { CompletionTable, ObjectPath } from '../types.js';
import type { MysqlSession } from './session.js';

/** Tables and columns of one database (the session's current one by default), for autocomplete. */
export async function mysqlListColumns(
  s: MysqlSession,
  path: ObjectPath,
): Promise<CompletionTable[]> {
  const rows = await s.rows<{ t: string; kind: string; c: string; dt: string }>(
    `SELECT c.TABLE_NAME AS t, t.TABLE_TYPE AS kind, c.COLUMN_NAME AS c, c.COLUMN_TYPE AS dt
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = COALESCE(?, DATABASE())
      ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION
      LIMIT 50000`,
    [path.database ?? null],
  );
  return group(rows, path.database);
}

export function group(
  rows: { s?: string; t: string; kind: string; c: string; dt: string }[],
  schema?: string,
): CompletionTable[] {
  const map = new Map<string, CompletionTable>();
  for (const r of rows) {
    const key = `${r.s ?? schema ?? ''}.${r.t}`;
    let t = map.get(key);
    if (!t) {
      t = {
        schema: r.s ?? schema,
        name: r.t,
        kind: /VIEW/i.test(r.kind) || r.kind === 'v' || r.kind === 'm' ? 'view' : 'table',
        columns: [],
      };
      map.set(key, t);
    }
    t.columns.push({ name: r.c, dataType: r.dt });
  }
  return [...map.values()];
}
