import { dataSqlGenerator, hexOf } from '../common/data-sql.js';
import type { DmlDialect } from '../common/dml.js';
import { mssqlDdl, nstr } from './ddl.js';

export const mssqlDialect: DmlDialect = {
  quoteIdent: mssqlDdl.quoteIdent,
  qualify: (t) => mssqlDdl.qualify(t),
  string: nstr,
  binary: (b) => `0x${hexOf(b)}`,
  boolean: (v) => (v ? '1' : '0'),
  asText: (col) => `CAST(${col} AS NVARCHAR(MAX))`,
  // Default collations are case-insensitive.
  ilike: 'LIKE',
  likeEscape: true,
  // OFFSET … FETCH needs an ORDER BY.
  page: (order, offset, limit) =>
    `${order || ' ORDER BY (SELECT NULL)'} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`,
  insertDefaults: (table) => `INSERT INTO ${table} DEFAULT VALUES`,
  maxInsertRows: 1000,
  top: true,
  identityInsert: (target, on) => `SET IDENTITY_INSERT ${target} ${on ? 'ON' : 'OFF'}`,
};

export const mssqlDataSql = dataSqlGenerator(mssqlDialect);
