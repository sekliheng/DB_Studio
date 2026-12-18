import type { DataSqlGenerator } from '../types.js';
import { buildCount, buildRowChanges, buildSelectPage, type DmlDialect } from './dml.js';

/** Wrap a dialect into the driver's DataSqlGenerator methods. */
export function dataSqlGenerator(d: DmlDialect): DataSqlGenerator {
  return {
    buildSelectPage: (q) => buildSelectPage(d, q),
    buildCount: (q) => buildCount(d, q),
    buildRowChanges: (table, changes, columns) => buildRowChanges(d, table, changes, columns),
  };
}

export const hexOf = (base64: string) => Buffer.from(base64, 'base64').toString('hex');
