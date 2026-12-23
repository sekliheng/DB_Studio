import type { CellValue, WriteValue } from '@dbstudio/shared';
import { cellToText, rowsToTsv } from '@/components/grid/format';

export type TextCopyFormat = 'tsv' | 'tsvHeader' | 'csv' | 'json' | 'markdown';
export type SqlCopyFormat = 'insert' | 'update';
export type CopyFormat = TextCopyFormat | SqlCopyFormat;

type Cell = CellValue | WriteValue | undefined;

const text = (v: Cell) =>
  v && typeof v === 'object' && !Array.isArray(v) && '$default' in v
    ? 'DEFAULT'
    : cellToText(v as CellValue);

export function toCsv(header: string[], rows: Cell[][]): string {
  const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  return [header, ...rows.map((r) => r.map(text))].map((r) => r.map(esc).join(',')).join('\r\n');
}

export function toJson(header: string[], rows: Cell[][]): string {
  return JSON.stringify(
    rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? null]))),
    null,
    2,
  );
}

export function toMarkdown(header: string[], rows: Cell[][], nullText = 'NULL'): string {
  const esc = (s: string) => s.replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');
  const line = (cells: string[]) => `| ${cells.map(esc).join(' | ')} |`;
  return [
    line(header),
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => line(r.map((v) => (v === null || v === undefined ? nullText : text(v))))),
  ].join('\n');
}

export function formatRows(format: TextCopyFormat, header: string[], rows: Cell[][]): string {
  switch (format) {
    case 'tsv':
      return rowsToTsv(null, rows as CellValue[][]);
    case 'tsvHeader':
      return rowsToTsv(header, rows as CellValue[][]);
    case 'csv':
      return toCsv(header, rows);
    case 'json':
      return toJson(header, rows);
    case 'markdown':
      return toMarkdown(header, rows);
  }
}

/** Parse clipboard text from a spreadsheet (TSV with quoted cells) into rows of strings. */
export function parseTsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = input.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}
