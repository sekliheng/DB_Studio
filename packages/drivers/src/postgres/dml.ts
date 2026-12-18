import { dataSqlGenerator, hexOf } from '../common/data-sql.js';
import type { DmlDialect } from '../common/dml.js';
import { quoteLiteral } from '../common/sql.js';
import { pgDdl, pgQuoteIdent } from './ddl.js';

/** Element of a PostgreSQL array literal: always double-quoted, so commas and braces are safe. */
function arrayElement(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (Array.isArray(v)) return `{${v.map(arrayElement).join(',')}}`;
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const isArrayType = (t?: string) =>
  Boolean(t && (t.startsWith('_') || t.endsWith('[]') || t === 'ARRAY'));

/**
 * PostgreSQL literals assume standard_conforming_strings = on (the default since 9.1), where a
 * backslash inside '...' is an ordinary character.
 */
export const pgDialect: DmlDialect = {
  quoteIdent: pgQuoteIdent,
  qualify: (t) => pgDdl.qualify(t),
  string: quoteLiteral,
  binary: (b) => `'\\x${hexOf(b)}'::bytea`,
  boolean: (v) => (v ? 'TRUE' : 'FALSE'),
  array: (v, column) =>
    isArrayType(column?.dataType) ? quoteLiteral(`{${v.map(arrayElement).join(',')}}`) : undefined,
  asText: (col) => `${col}::text`,
  ilike: 'ILIKE',
  insertDefaults: (table) => `INSERT INTO ${table} DEFAULT VALUES`,
  // GENERATED ALWAYS identity columns accept explicit values only with OVERRIDING SYSTEM VALUE.
  insertRows: (target, columns, rows, defs) =>
    defs.some((c) => c?.identity === 'always')
      ? `INSERT INTO ${target} ${columns} OVERRIDING SYSTEM VALUE VALUES ${rows.join(',\n  ')}`
      : undefined,
  afterLoad: (table, columns) => {
    const target = pgDdl.qualify(table);
    return columns
      .filter((c) => c.identity || c.autoIncrement)
      .map((c) => {
        const col = pgQuoteIdent(c.name);
        return (
          `SELECT setval(pg_get_serial_sequence(${quoteLiteral(target)}, ${quoteLiteral(c.name)}), ` +
          `GREATEST(COALESCE(MAX(${col}), 0), 1), MAX(${col}) IS NOT NULL) FROM ${target}`
        );
      });
  },
};

export const pgDataSql = dataSqlGenerator(pgDialect);
