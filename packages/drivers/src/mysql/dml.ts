import { dataSqlGenerator, hexOf } from '../common/data-sql.js';
import type { DmlDialect } from '../common/dml.js';
import { mysqlDdl } from './ddl.js';

/**
 * MySQL string literal. Backslash is an escape character unless the server runs with
 * NO_BACKSLASH_ESCAPES, so it is doubled along with the quote.
 */
export function mysqlString(v: string): string {
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\0/g, '\\0')}'`;
}

export const mysqlDialect: DmlDialect = {
  quoteIdent: mysqlDdl.quoteIdent,
  qualify: (t) => mysqlDdl.qualify(t),
  string: mysqlString,
  binary: (b) => (b ? `X'${hexOf(b)}'` : "''"),
  boolean: (v) => (v ? 'TRUE' : 'FALSE'),
  asText: (col) => `CAST(${col} AS CHAR)`,
  // MySQL LIKE follows the column collation, which is case-insensitive by default.
  ilike: 'LIKE',
  singleRowSuffix: 'LIMIT 1',
  insertDefaults: (table) => `INSERT INTO ${table} () VALUES ()`,
};

export const mysqlDataSql = dataSqlGenerator(mysqlDialect);
