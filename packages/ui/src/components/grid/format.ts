import type { CellValue } from '@dbstudio/shared';
import { formatDate } from '@/lib/date-format';

export type CellKind = 'null' | 'binary' | 'json' | 'number' | 'bool' | 'text';

/** Display text for a cell. Long text is cut for the grid; the detail view shows all of it. */
export function formatCell(
  v: CellValue | undefined,
  nullDisplay: string,
  max = 500,
  /** Format for date values; only for display, never for editing or copying. */
  dateFormat = '',
): { text: string; kind: CellKind } {
  if (v === null || v === undefined) return { text: nullDisplay, kind: 'null' };
  if (typeof v === 'number') return { text: String(v), kind: 'number' };
  if (typeof v === 'boolean') return { text: v ? 'true' : 'false', kind: 'bool' };
  if (typeof v === 'string' && dateFormat) v = formatDate(v, dateFormat);
  if (typeof v === 'string')
    return { text: v.length > max ? `${v.slice(0, max)}…` : v, kind: 'text' };
  if (!Array.isArray(v) && typeof v.$binary === 'string') {
    const bytes = Math.floor((v.$binary.length * 3) / 4);
    return { text: `(BLOB) ${bytes} bytes`, kind: 'binary' };
  }
  const json = JSON.stringify(v);
  return { text: json.length > max ? `${json.slice(0, max)}…` : json, kind: 'json' };
}

/** Plain text for copying (full value, NULL as empty for TSV). */
export function cellToText(v: CellValue | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (!Array.isArray(v) && typeof v.$binary === 'string') return v.$binary;
  return JSON.stringify(v);
}

export function rowsToTsv(header: string[] | null, rows: (CellValue | undefined)[][]): string {
  const esc = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const lines = rows.map((r) => r.map((c) => esc(cellToText(c))).join('\t'));
  return (header ? [header.map(esc).join('\t'), ...lines] : lines).join('\n');
}
