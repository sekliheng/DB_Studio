import type { CellValue, WriteValue } from '@dbstudio/shared';
import { parseTsv } from './copy-as';
import type { EditColumn } from './columns';
import { insertRow, setCell, type Pending } from './pending';

/**
 * Clipboard text as rows of cells. Spreadsheets (Excel, Google Sheets) and our own grid copy
 * tab-separated rows; quoted cells may hold tabs and line breaks, and lines may end in \r\n.
 * Text with neither a tab nor a line break is one cell, taken literally (quotes included).
 */
export function parseClipboard(text: string): string[][] {
  const single = text.replace(/\r?\n$/, '');
  if (!/[\t\r\n]/.test(single)) return [[single]];
  return parseTsv(text);
}

export type Converted = { ok: true; value: WriteValue } | { ok: false; error: string };

/** Reasons a pasted value is refused; keys under `data.pasteInvalid`. */
export type PasteError = 'number' | 'integer' | 'boolean' | 'date' | 'time' | 'datetime' | 'json';

const fail = (error: PasteError): Converted => ({ ok: false, error });

/**
 * Converts pasted text to a value for the column's type. The exact text `NULL` is SQL NULL when
 * `nullAsNull` is on; an empty string stays an empty string (and is refused by typed columns).
 */
export function convertPasted(
  text: string,
  col: Pick<EditColumn, 'family' | 'dataType'>,
  nullAsNull: boolean,
): Converted {
  if (nullAsNull && text === 'NULL') return { ok: true, value: null };
  const t = text.trim();
  switch (col.family) {
    case 'number': {
      const n = Number(t.replace(/,(?=\d{3}\b)/g, ''));
      if (t === '' || !Number.isFinite(n)) return fail('number');
      return { ok: true, value: n };
    }
    case 'bigint':
      // Kept as text: larger than JavaScript numbers can hold exactly.
      return /^[+-]?\d+$/.test(t) ? { ok: true, value: t } : fail('integer');
    case 'boolean': {
      const v = t.toLowerCase();
      if (['true', 't', '1', 'yes', 'y', 'on'].includes(v)) return { ok: true, value: true };
      if (['false', 'f', '0', 'no', 'n', 'off'].includes(v)) return { ok: true, value: false };
      return fail('boolean');
    }
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t))
        ? { ok: true, value: t }
        : fail('date');
    case 'time':
      return /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t) ? { ok: true, value: t } : fail('time');
    case 'datetime':
      return /^\d{4}-\d{2}-\d{2}([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/.test(
        t,
      ) && !Number.isNaN(Date.parse(t.replace(' ', 'T')))
        ? { ok: true, value: t }
        : fail('datetime');
    case 'json':
      try {
        JSON.parse(t);
        return { ok: true, value: t };
      } catch {
        return fail('json');
      }
    default:
      return { ok: true, value: text };
  }
}

export interface PastePlan {
  /** The pending changes with the pasted values applied (one undo step). */
  apply(p: Pending): Pending;
  /** Cells left out because the value does not fit the column: `row:col` -> reason. */
  errors: Map<string, PasteError>;
  /** Cells that took a value. */
  applied: number;
  /** Rows the block needs past the last row (only added when `addRows` is set). */
  extraRows: number;
}

/**
 * Plans pasting a block at `start`, filling across and down. Read-only columns, deleted rows and
 * cells past the last column are skipped; rows past the end are added only with `addRows`.
 */
export function planPaste(o: {
  data: string[][];
  start: { row: number; col: number };
  columns: EditColumn[];
  baseRows: CellValue[][];
  resultNames: string[];
  rowCount: number;
  deleted: number[];
  nullAsNull: boolean;
  addRows: boolean;
}): PastePlan {
  const errors = new Map<string, PasteError>();
  const writes: { row: number; column: string; value: WriteValue }[] = [];
  const lastRow = o.start.row + o.data.length - 1;
  const extraRows = Math.max(0, lastRow - (o.rowCount - 1));
  o.data.forEach((cells, r) => {
    const row = o.start.row + r;
    if (row >= o.rowCount && !o.addRows) return;
    if (o.deleted.includes(row)) return;
    cells.forEach((text, c) => {
      const colIndex = o.start.col + c;
      const col = o.columns[colIndex];
      if (!col || col.readOnly) return;
      const v = convertPasted(text, col, o.nullAsNull);
      if (v.ok) writes.push({ row, column: col.name, value: v.value });
      else errors.set(`${row}:${colIndex}`, v.error as PasteError);
    });
  });
  return {
    errors,
    applied: writes.length,
    extraRows,
    apply(p) {
      let out = p;
      if (o.addRows)
        while (o.baseRows.length + out.inserted.length <= lastRow) out = insertRow(out);
      for (const w of writes)
        out = setCell(out, o.baseRows, o.resultNames, w.row, w.column, w.value);
      return out;
    },
  };
}
