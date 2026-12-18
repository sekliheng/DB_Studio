import { dataSqlGenerator, hexOf } from '../common/data-sql.js';
import type { DmlDialect } from '../common/dml.js';
import { quoteLiteral } from '../common/sql.js';
import { defaultSql, sqliteDdl } from './ddl.js';

export const sqliteDialect: DmlDialect = {
  quoteIdent: sqliteDdl.quoteIdent,
  qualify: (t) => sqliteDdl.qualify(t),
  string: quoteLiteral,
  binary: (b) => `X'${hexOf(b)}'`,
  // SQLite stores booleans as integers.
  boolean: (v) => (v ? '1' : '0'),
  asText: (col) => `CAST(${col} AS TEXT)`,
  // LIKE is case-insensitive for ASCII in SQLite.
  ilike: 'LIKE',
  likeEscape: true,
  insertDefaults: (table) => `INSERT INTO ${table} DEFAULT VALUES`,
  defaultExpression: (column) =>
    column?.defaultValue != null && column.defaultValue !== ''
      ? defaultSql(column.defaultValue)
      : 'NULL',
};

export const sqliteDataSql = dataSqlGenerator(sqliteDialect);
