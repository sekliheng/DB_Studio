import type { DataSqlGenerator } from '../types.js';
import {
  buildCount,
  buildDeleteAll,
  buildInsertRows,
  buildRowChanges,
  buildSelect,
  buildSelectPage,
  type DmlDialect,
} from './dml.js';
import { buildQuery } from './query-builder.js';

/** Wrap a dialect into the driver's DataSqlGenerator methods. */
export function dataSqlGenerator(d: DmlDialect): DataSqlGenerator {
  return {
    buildSelectPage: (q) => buildSelectPage(d, q),
    buildCount: (q) => buildCount(d, q),
    buildRowChanges: (table, changes, columns) => buildRowChanges(d, table, changes, columns),
    buildSelect: (q) => buildSelect(d, q),
    buildInsertRows: (table, names, rows, columns) =>
      buildInsertRows(d, table, names, rows, columns),
    buildDeleteAll: (table) => buildDeleteAll(d, table),
    buildQuery: (q) => buildQuery(d, q),
    buildAfterLoad: (table, columns) => d.afterLoad?.(table, columns) ?? [],
  };
}

export const hexOf = (base64: string) => Buffer.from(base64, 'base64').toString('hex');
