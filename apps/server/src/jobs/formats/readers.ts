import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { parse as parseCsv } from 'csv-parse';
import ExcelJS from 'exceljs';
import iconv from 'iconv-lite';
import { SaxesParser } from 'saxes';
import chain from 'stream-chain';
import { parser as jsonParser } from 'stream-json';
import { pick } from 'stream-json/filters/pick.js';
import { streamArray } from 'stream-json/streamers/stream-array.js';
import { streamValues } from 'stream-json/streamers/stream-values.js';
import type { ImportFormat, ImportFormatOptions } from '@dbstudio/shared';
import { xlsxSheets } from './xlsx-sheets.js';

/** A value as read from a file, before it is converted for the target column. */
export type RawValue = string | number | boolean | Date | null;

export interface RecordSource {
  fields: string[];
  records: AsyncGenerator<RawValue[]>;
  /** Excel: every sheet name in the workbook. */
  sheets?: string[];
  /** Notes found while reading (e.g. fields that appeared after sampling). */
  warnings: string[];
}

/** Records read before the field list of JSON/XML files is fixed. */
const FIELD_SAMPLE = 200;

function decoded(path: string, encoding: string): Readable {
  return createReadStream(path).pipe(iconv.decodeStream(encoding)) as unknown as Readable;
}

/** Unique, non-empty field names (`col3`, `name_2`, …). */
export function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((raw, i) => {
    const base = raw.trim() || `col${i + 1}`;
    let n = base;
    for (let k = 2; seen.has(n.toLowerCase()); k++) n = `${base}_${k}`;
    seen.add(n.toLowerCase());
    return n;
  });
}

/** Rows (arrays) with a header row and a first data row, as in CSV and Excel sheets. */
async function fromRows(
  rows: AsyncIterable<RawValue[]>,
  o: ImportFormatOptions,
  extra: Pick<RecordSource, 'sheets'> = {},
): Promise<RecordSource> {
  const it = rows[Symbol.asyncIterator]();
  const first = o.firstDataRow ?? o.headerRow + 1;
  const buffered: RawValue[][] = [];
  let header: RawValue[] | undefined;
  let rowNo = 0;
  // Read up to the header and a sample of data rows to size the field list.
  while (buffered.length < FIELD_SAMPLE) {
    const next = await it.next();
    if (next.done) break;
    rowNo++;
    if (rowNo === o.headerRow) header = next.value;
    else if (rowNo >= first) buffered.push(next.value);
  }
  const width = Math.max(header?.length ?? 0, ...buffered.map((r) => r.length), 0);
  const names = Array.from({ length: width }, (_, i) =>
    header && header[i] !== null && header[i] !== undefined ? String(header[i]) : `col${i + 1}`,
  );
  const fields = uniqueNames(names);
  const fit = (r: RawValue[]) =>
    r.length === width
      ? r
      : [...r, ...Array<RawValue>(Math.max(0, width - r.length)).fill(null)].slice(0, width);
  async function* records() {
    for (const r of buffered) yield fit(r);
    for (;;) {
      const next = await it.next();
      if (next.done) return;
      rowNo++;
      if (rowNo >= first) yield fit(next.value);
    }
  }
  return { fields, records: records(), warnings: [], ...extra };
}

/** Objects (JSON, XML) → arrays; fields are the keys seen in the first records, in order. */
async function fromObjects(
  objects: AsyncIterable<Record<string, RawValue>>,
): Promise<RecordSource> {
  const it = objects[Symbol.asyncIterator]();
  const sample: Record<string, RawValue>[] = [];
  const keys: string[] = [];
  const known = new Set<string>();
  while (sample.length < FIELD_SAMPLE) {
    const next = await it.next();
    if (next.done) break;
    sample.push(next.value);
    for (const k of Object.keys(next.value))
      if (!known.has(k)) {
        known.add(k);
        keys.push(k);
      }
  }
  const warnings: string[] = [];
  const unknown = new Set<string>();
  const toRow = (o: Record<string, RawValue>) => {
    for (const k of Object.keys(o))
      if (!known.has(k) && !unknown.has(k)) {
        unknown.add(k);
        warnings.push(`Field "${k}" first appears after record ${FIELD_SAMPLE} and is skipped`);
      }
    return keys.map((k) => o[k] ?? null);
  };
  async function* records() {
    for (const o of sample) yield toRow(o);
    for (;;) {
      const next = await it.next();
      if (next.done) return;
      yield toRow(next.value);
    }
  }
  return { fields: keys, records: records(), warnings };
}

/* ---------------------------------------- formats ---------------------------------------- */

function csvRows(path: string, o: ImportFormatOptions, tab: boolean): AsyncIterable<RawValue[]> {
  return decoded(path, o.encoding).pipe(
    parseCsv({
      delimiter: tab ? '\t' : o.delimiter,
      quote: o.quote || false,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      bom: true,
    }),
  );
}

async function* fixedRows(path: string, o: ImportFormatOptions): AsyncGenerator<RawValue[]> {
  const fields = o.fixedFields ?? [];
  const lines = createInterface({ input: decoded(path, o.encoding), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    yield fields.map((f) => line.slice(f.start - 1, f.start - 1 + f.length));
  }
}

/** An Excel cell's value as a plain value (formulas give their cached result). */
export function excelCell(v: ExcelJS.CellValue): RawValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return excelCell((v.result ?? null) as ExcelJS.CellValue);
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('error' in v) return null;
  }
  return String(v);
}

async function excelSource(path: string, o: ImportFormatOptions): Promise<RecordSource> {
  const listed = await xlsxSheets(path);
  const byPart = new Map(listed.map((s) => [s.part, s.name]));
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(path, {
    worksheets: 'emit',
    sharedStrings: 'cache',
    hyperlinks: 'ignore',
    styles: 'cache',
    entries: 'ignore',
  });
  const sheets = listed.map((s) => s.name);
  if (o.sheet && listed.length && !sheets.includes(o.sheet))
    throw new Error(`Sheet "${o.sheet}" not found`);
  const sheetIt = reader[Symbol.asyncIterator]();
  let chosen: AsyncIterable<ExcelJS.Row> | undefined;
  for (;;) {
    const next = await sheetIt.next();
    if (next.done) break;
    const ws = next.value as unknown as AsyncIterable<ExcelJS.Row> & {
      name: string;
      id: number | string;
    };
    // Unmatched sheets keep exceljs' placeholder name and their part number as id.
    const name = ws.name === `Sheet${ws.id}` ? (byPart.get(String(ws.id)) ?? ws.name) : ws.name;
    if (!listed.length) sheets.push(name);
    if (!o.sheet || name === o.sheet) {
      chosen = ws;
      break;
    }
    // Skipped sheets still have to be read through.
    for await (const _row of ws) void _row;
  }
  if (!chosen)
    throw new Error(o.sheet ? `Sheet "${o.sheet}" not found` : 'The workbook has no sheets');
  const sheet = chosen;
  async function* rows(): AsyncGenerator<RawValue[]> {
    let expected = 1;
    for await (const row of sheet) {
      // Empty rows are not in the file: keep row numbers right for header/first-row options.
      for (; expected < row.number; expected++) yield [];
      expected = row.number + 1;
      const values = row.values as ExcelJS.CellValue[];
      yield values.slice(1).map((v) => excelCell(v));
    }
  }
  const src = await fromRows(rows(), o, { sheets });
  return src;
}

/** A JSON value as a flat field value: nested objects and arrays become JSON text. */
function flat(v: unknown): RawValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  return JSON.stringify(v);
}

function flatRecord(v: unknown): Record<string, RawValue> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const out: Record<string, RawValue> = {};
    for (const [k, x] of Object.entries(v)) out[k] = flat(x);
    return out;
  }
  return { value: flat(v) };
}

async function jsonSource(path: string, o: ImportFormatOptions): Promise<RecordSource> {
  // Peek at the first character: an array streams element by element; otherwise the file is
  // read as a stream of values (one object, or JSON Lines).
  const head = await firstChar(path, o.encoding);
  const steps: unknown[] = [decoded(path, o.encoding), jsonParser({ jsonStreaming: true })];
  if (o.jsonPath?.trim()) steps.push(pick({ filter: o.jsonPath.trim() }), streamArray());
  else steps.push(head === '[' ? streamArray() : streamValues());
  const pipeline = chain(steps as Parameters<typeof chain>[0]);
  async function* objects() {
    for await (const item of pipeline as AsyncIterable<{ value: unknown }>)
      yield flatRecord(item.value);
  }
  return fromObjects(objects());
}

async function firstChar(path: string, encoding: string): Promise<string> {
  for await (const chunk of decoded(path, encoding)) {
    const m = /\S/.exec(String(chunk));
    if (m) return m[0];
  }
  return '';
}

async function* xmlObjects(
  path: string,
  o: ImportFormatOptions,
): AsyncGenerator<Record<string, RawValue>> {
  const sax = new SaxesParser();
  const done: Record<string, RawValue>[] = [];
  let rowTag = o.xmlRow?.trim() || undefined;
  let depth = 0;
  let rowDepth = 0;
  let current: Record<string, RawValue> | undefined;
  let field: string | undefined;
  let text = '';
  let isNull = false;
  sax.on('opentag', (tag) => {
    depth++;
    if (!current) {
      // Without a row tag the first element under the root is the record element.
      if (!rowTag && depth === 2) rowTag = tag.name;
      if (tag.name === rowTag) {
        current = {};
        rowDepth = depth;
        for (const [k, v] of Object.entries(tag.attributes)) current[k] = String(v);
      }
    } else if (depth === rowDepth + 1) {
      field = tag.name;
      text = '';
      isNull = tag.attributes.null === 'true' || tag.attributes['xsi:nil'] === 'true';
    }
  });
  sax.on('text', (t) => {
    if (field !== undefined) text += t;
  });
  sax.on('cdata', (t) => {
    if (field !== undefined) text += t;
  });
  sax.on('closetag', (tag) => {
    if (current && field !== undefined && depth === rowDepth + 1 && tag.name === field) {
      current[field] = isNull ? null : text;
      field = undefined;
    } else if (current && depth === rowDepth && tag.name === rowTag) {
      done.push(current);
      current = undefined;
    }
    depth--;
  });
  for await (const chunk of decoded(path, o.encoding)) {
    sax.write(String(chunk));
    while (done.length) yield done.shift()!;
  }
  sax.close();
  while (done.length) yield done.shift()!;
}

/** Open an import file as a stream of records with a fixed field list. */
export async function openRecords(
  path: string,
  format: Exclude<ImportFormat, 'sql'>,
  o: ImportFormatOptions,
): Promise<RecordSource> {
  switch (format) {
    case 'csv':
      return fromRows(csvRows(path, o, false), o);
    case 'tsv':
      return fromRows(csvRows(path, o, true), o);
    case 'fixed': {
      const names = (o.fixedFields ?? []).map((f) => f.name);
      if (!names.length) throw new Error('Define the field positions of the fixed-width file');
      const src = await fromRows(fixedRows(path, o), {
        ...o,
        headerRow: 0,
        firstDataRow: o.firstDataRow ?? o.headerRow + 1,
      });
      // Skip header lines when the file has one; names come from the field definitions.
      return { ...src, fields: uniqueNames(names) };
    }
    case 'xlsx':
      return excelSource(path, o);
    case 'json':
      return jsonSource(path, o);
    case 'xml':
      return fromObjects(xmlObjects(path, o));
  }
}

/** Decoded text chunks of a file, for SQL scripts. */
export function openText(path: string, encoding: string): AsyncIterable<string> {
  const stream = decoded(path, encoding);
  return (async function* () {
    for await (const chunk of stream) yield String(chunk);
  })();
}
