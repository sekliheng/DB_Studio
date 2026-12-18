import type { CellValue, ResultColumn } from '../types.js';
import { toCell } from '../common/values.js';

/** Type name of a tedious column (`sql.Int` → "int"). */
export function typeName(col: { type?: { declaration?: string; name?: string } }): string {
  return (col.type?.declaration ?? col.type?.name ?? '').toLowerCase();
}

export function mssqlFamily(t: string): ResultColumn['family'] {
  switch (t) {
    case 'bigint':
      return 'bigint';
    case 'int':
    case 'smallint':
    case 'tinyint':
    case 'decimal':
    case 'numeric':
    case 'money':
    case 'smallmoney':
    case 'float':
    case 'real':
      return 'number';
    case 'bit':
      return 'boolean';
    case 'date':
      return 'date';
    case 'time':
      return 'time';
    case 'datetime':
    case 'datetime2':
    case 'smalldatetime':
    case 'datetimeoffset':
      return 'datetime';
    case 'binary':
    case 'varbinary':
    case 'image':
    case 'udt':
      return 'binary';
    case 'char':
    case 'nchar':
    case 'varchar':
    case 'nvarchar':
    case 'text':
    case 'ntext':
    case 'uniqueidentifier':
    case 'xml':
      return 'string';
    default:
      return 'other';
  }
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * Date values arrive as JS Dates whose UTC fields hold the stored wall-clock value (useUTC), so
 * they are printed from the UTC fields without a zone; datetimeoffset keeps its instant (ISO, Z).
 */
export function mssqlCell(v: unknown, type: string): CellValue {
  if (!(v instanceof Date)) return toCell(v);
  if (Number.isNaN(v.getTime())) return null;
  const date = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  const ms = v.getUTCMilliseconds();
  const time = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}${ms ? `.${pad(ms, 3)}` : ''}`;
  switch (type) {
    case 'date':
      return date;
    case 'time':
      return time;
    case 'datetimeoffset':
      return v.toISOString();
    default:
      return `${date} ${time}`;
  }
}
