import { group } from '../mysql/columns.js';
import type { CompletionTable, ObjectPath } from '../types.js';
import type { PgSession } from './session.js';

/** Tables, views and their columns in user schemas (or one schema), for autocomplete. */
export async function pgListColumns(s: PgSession, path: ObjectPath): Promise<CompletionTable[]> {
  const rows = await s.rows<{ s: string; t: string; kind: string; c: string; dt: string }>(
    `SELECT n.nspname::text AS s, c.relname::text AS t, c.relkind::text AS kind,
            a.attname::text AS c, format_type(a.atttypid, a.atttypmod) AS dt
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE c.relkind IN ('r','p','v','m','f')
        AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\\_%'
        AND ($1::text IS NULL OR n.nspname = $1)
      ORDER BY n.nspname, c.relname, a.attnum
      LIMIT 50000`,
    [path.schema ?? null],
  );
  return group(rows);
}
