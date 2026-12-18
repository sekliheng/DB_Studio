import type { CellValue } from '../types.js';

/** Convert a driver value into a JSON-safe cell value (see CellValue). */
export function toCell(v: unknown): CellValue {
  if (v === null || v === undefined) return null;
  switch (typeof v) {
    case 'string':
    case 'boolean':
      return v;
    case 'number':
      return Number.isFinite(v) ? v : String(v);
    case 'bigint':
      return v.toString();
    case 'object':
      if (Buffer.isBuffer(v)) return { $binary: v.toString('base64') };
      if (v instanceof Uint8Array) return { $binary: Buffer.from(v).toString('base64') };
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
      if (Array.isArray(v)) return v.map(toCell);
      return JSON.parse(
        JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)),
      ) as Record<string, unknown>;
    default:
      return String(v);
  }
}

export function rowToCells(row: unknown[]): CellValue[] {
  return row.map(toCell);
}
