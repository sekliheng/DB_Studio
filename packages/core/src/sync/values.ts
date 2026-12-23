import type { CellValue } from '@dbstudio/shared';

/**
 * Comparable text for a cell, so that the same value read from two connections matches:
 * numbers without insignificant zeros, booleans as 1/0, timestamps without a `T`, a `Z` or
 * trailing zero fractions, JSON with sorted keys.
 */
export function normValue(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return normNumber(String(v));
  if (typeof v === 'string') {
    if (/^-?\d+(\.\d+)?$/.test(v)) return normNumber(v);
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]00(?::?00)?)?$/.exec(v);
    if (m) {
      const frac = (m[3] ?? '').replace(/\.?0+$/, '');
      return `${m[1]} ${m[2]}${frac}`;
    }
    return v;
  }
  if (Array.isArray(v)) return JSON.stringify(v.map((x) => normValue(x as CellValue)));
  if ('$binary' in v) return `b:${String(v.$binary)}`;
  return stableJson(v);
}

function normNumber(s: string): string {
  let out = s.startsWith('-') ? s.slice(1) : s;
  const neg = s.startsWith('-');
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  out = out.replace(/^0+(?=\d)/, '');
  return neg && out !== '0' ? `-${out}` : out;
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

export const sameValue = (a: CellValue, b: CellValue) => normValue(a) === normValue(b);

/** Identity of a row by its first `n` (key) values. */
export const rowKey = (row: readonly CellValue[], n: number) =>
  JSON.stringify(row.slice(0, n).map((v) => normValue(v)));
