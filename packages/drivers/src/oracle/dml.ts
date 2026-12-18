import { dataSqlGenerator, hexOf } from '../common/data-sql.js';
import type { DmlDialect } from '../common/dml.js';
import { quoteLiteral } from '../common/sql.js';
import { oracleDdl } from './ddl.js';

export const oracleDialect: DmlDialect = {
  quoteIdent: oracleDdl.quoteIdent,
  qualify: (t) => oracleDdl.qualify(t),
  string: quoteLiteral,
  binary: (b) => `HEXTORAW('${hexOf(b)}')`,
  boolean: (v) => (v ? '1' : '0'),
  asText: (col) => `TO_CHAR(${col})`,
  // LIKE is case-sensitive in Oracle: both sides are upper-cased.
  ilike: 'LIKE',
  foldCase: true,
  likeEscape: true,
  page: (order, offset, limit) => `${order} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`,
  // There is no DEFAULT VALUES: name one column and give it its default.
  insertDefaults: (table, columns) =>
    `INSERT INTO ${table} (${oracleDdl.quoteIdent(columns?.[0]?.name ?? 'ID')}) VALUES (DEFAULT)`,
};

export const oracleDataSql = dataSqlGenerator(oracleDialect);
