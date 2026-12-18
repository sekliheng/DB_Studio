import pg from 'pg';
import type { ResultColumn } from '../types.js';

const KEEP_AS_TEXT = new Set([
  1082, // date
  1083, // time
  1114, // timestamp
  1184, // timestamptz
  1266, // timetz
  1186, // interval
]);
const TEXT_ARRAY_OF = new Set([
  1182, // date[]
  1183, // time[]
  1115, // timestamp[]
  1185, // timestamptz[]
  1270, // timetz[]
  1187, // interval[]
]);

/**
 * Per-connection type parsers. Dates and timestamps stay as the server's text so the UI shows
 * exactly what is stored (no time-zone shifting through JS Date); int8/numeric stay strings
 * (pg default) to avoid precision loss.
 */
export const pgTypes = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (format !== 'binary') {
      if (KEEP_AS_TEXT.has(oid)) return (v: string) => v;
      if (TEXT_ARRAY_OF.has(oid)) return pg.types.getTypeParser(1009 as never, 'text'); // text[]
    }
    return pg.types.getTypeParser(oid, format ?? 'text');
  },
} as unknown as pg.CustomTypesConfig;

export function pgFamily(oid: number, typname?: string): ResultColumn['family'] {
  switch (oid) {
    case 16:
      return 'boolean';
    case 21:
    case 23:
    case 26:
    case 700:
    case 701:
      return 'number';
    case 20:
    case 1700:
      return 'bigint';
    case 1082:
      return 'date';
    case 1083:
    case 1266:
      return 'time';
    case 1114:
    case 1184:
      return 'datetime';
    case 114:
    case 3802:
      return 'json';
    case 17:
      return 'binary';
    case 25:
    case 1043:
    case 1042:
    case 19:
    case 18:
    case 2950:
      return 'string';
    default:
      return typname && !typname.startsWith('_') && !typname.endsWith(']') ? 'string' : 'other';
  }
}
