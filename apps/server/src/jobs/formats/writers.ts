import { createWriteStream, type WriteStream } from 'node:fs';
import { once } from 'node:events';
import ExcelJS from 'exceljs';
import type { CellValue, ExportFormat, ExportOptions, ResultColumn } from '@dbstudio/shared';

/** One table (or query result) being written. */
export interface TableMeta {
  name: string;
  columns: ResultColumn[];
}

/**
 * A streaming file writer. `begin`/`rows`/`end` may repeat for several tables when the format
 * holds more than one (Excel sheets, SQL scripts); other formats get one writer per table.
 */
export interface FileWriter {
  begin(meta: TableMeta, preamble?: string[]): Promise<void>;
  rows(rows: CellValue[][]): Promise<void>;
  end(): Promise<void>;
  close(): Promise<void>;
}

export const EXTENSIONS: Record<ExportFormat, string> = {
  csv: 'csv',
  tsv: 'tsv',
  xlsx: 'xlsx',
  json: 'json',
  jsonl: 'jsonl',
  xml: 'xml',
  sql: 'sql',
  markdown: 'md',
  html: 'html',
};

/** Formats that put every table in one file; the rest get one file per table (zipped). */
export const MULTI_TABLE_FORMATS = new Set<ExportFormat>(['xlsx', 'sql']);

const isBinary = (v: unknown): v is { $binary: string } =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && '$binary' in v;

const hex = (b64: string) => `0x${Buffer.from(b64, 'base64').toString('hex')}`;

/** A cell as text; `null` stays null so each format can render it its own way. */
export function cellText(v: CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (isBinary(v)) return hex(v.$binary);
  return JSON.stringify(v);
}

/** A cell for JSON output: binary as base64 text, everything else as is. */
function jsonValue(v: CellValue): unknown {
  if (isBinary(v)) return v.$binary;
  return v ?? null;
}

class TextOut {
  readonly #out: WriteStream;
  constructor(path: string) {
    this.#out = createWriteStream(path);
  }
  async write(s: string): Promise<void> {
    if (!this.#out.write(s)) await once(this.#out, 'drain');
  }
  async close(): Promise<void> {
    this.#out.end();
    await once(this.#out, 'finish');
  }
}

abstract class TextWriter implements FileWriter {
  protected readonly out: TextOut;
  protected readonly nl: string;
  protected meta: TableMeta = { name: '', columns: [] };

  constructor(
    path: string,
    protected readonly o: ExportOptions,
  ) {
    this.out = new TextOut(path);
    this.nl = o.lineEnding === 'crlf' ? '\r\n' : '\n';
  }

  async begin(meta: TableMeta): Promise<void> {
    this.meta = meta;
    if (this.o.bom) await this.out.write('﻿');
    await this.head();
  }

  async rows(rows: CellValue[][]): Promise<void> {
    let chunk = '';
    for (const r of rows) chunk += this.row(r);
    if (chunk) await this.out.write(chunk);
  }

  async end(): Promise<void> {
    await this.tail();
  }

  async close(): Promise<void> {
    await this.out.close();
  }

  protected abstract head(): Promise<void>;
  protected abstract row(r: CellValue[]): string;
  protected async tail(): Promise<void> {}
}

class DelimitedWriter extends TextWriter {
  readonly #sep: string;
  constructor(path: string, o: ExportOptions, tab: boolean) {
    super(path, o);
    this.#sep = tab ? '\t' : o.delimiter;
  }

  #field(s: string): string {
    const q = this.o.quote;
    if (!q) return s;
    const needs = s.includes(this.#sep) || s.includes(q) || /[\r\n]/.test(s) || /^\s|\s$/.test(s);
    return needs ? `${q}${s.split(q).join(q + q)}${q}` : s;
  }

  protected async head(): Promise<void> {
    if (this.o.header)
      await this.out.write(
        this.meta.columns.map((c) => this.#field(c.name)).join(this.#sep) + this.nl,
      );
  }

  protected row(r: CellValue[]): string {
    return (
      r
        .map((v) => {
          const t = cellText(v);
          return t === null ? this.o.nullText : this.#field(t);
        })
        .join(this.#sep) + this.nl
    );
  }
}

class JsonWriter extends TextWriter {
  #first = true;
  constructor(
    path: string,
    o: ExportOptions,
    private readonly lines: boolean,
  ) {
    super(path, o);
  }

  #object(r: CellValue[]): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    this.meta.columns.forEach((c, i) => (obj[c.name] = jsonValue(r[i] ?? null)));
    return obj;
  }

  protected async head(): Promise<void> {
    if (!this.lines) await this.out.write('[');
  }

  protected row(r: CellValue[]): string {
    if (this.lines) return JSON.stringify(this.#object(r)) + this.nl;
    const body = this.o.jsonPretty
      ? JSON.stringify(this.#object(r), null, 2).replace(/\n/g, `${this.nl}  `)
      : JSON.stringify(this.#object(r));
    const sep = this.#first ? '' : ',';
    this.#first = false;
    return `${sep}${this.nl}  ${body}`;
  }

  protected override async tail(): Promise<void> {
    if (!this.lines) await this.out.write(`${this.#first ? '' : this.nl}]${this.nl}`);
  }
}

const xmlEscape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 cannot carry at all.
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** A valid XML element name for a column; invalid characters become `_`. */
export function xmlName(name: string): string {
  let n = name.replace(/[^\p{L}\p{N}_.-]/gu, '_');
  if (!/^[\p{L}_]/u.test(n)) n = `_${n}`;
  if (/^xml/i.test(n)) n = `_${n}`;
  return n;
}

class XmlWriter extends TextWriter {
  #names: string[] = [];

  protected async head(): Promise<void> {
    this.#names = this.meta.columns.map((c) => xmlName(c.name));
    await this.out.write(
      `<?xml version="1.0" encoding="UTF-8"?>${this.nl}<${xmlName(this.o.xmlRoot)}>${this.nl}`,
    );
  }

  protected row(r: CellValue[]): string {
    const tag = xmlName(this.o.xmlRow);
    const fields = r
      .map((v, i) => {
        const n = this.#names[i]!;
        const t = cellText(v);
        return t === null ? `    <${n} null="true"/>` : `    <${n}>${xmlEscape(t)}</${n}>`;
      })
      .join(this.nl);
    return `  <${tag}>${this.nl}${fields}${this.nl}  </${tag}>${this.nl}`;
  }

  protected override async tail(): Promise<void> {
    await this.out.write(`</${xmlName(this.o.xmlRoot)}>${this.nl}`);
  }
}

const mdCell = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

class MarkdownWriter extends TextWriter {
  protected async head(): Promise<void> {
    const names = this.meta.columns.map((c) => mdCell(c.name));
    await this.out.write(
      `| ${names.join(' | ')} |${this.nl}|${names.map(() => ' --- ').join('|')}|${this.nl}`,
    );
  }

  protected row(r: CellValue[]): string {
    return `| ${r.map((v) => mdCell(cellText(v) ?? this.o.nullText)).join(' | ')} |${this.nl}`;
  }
}

class HtmlWriter extends TextWriter {
  protected async head(): Promise<void> {
    const title = xmlEscape(this.meta.name);
    const nl = this.nl;
    await this.out.write(
      `<!DOCTYPE html>${nl}<html>${nl}<head>${nl}<meta charset="utf-8">${nl}<title>${title}</title>${nl}` +
        `<style>table{border-collapse:collapse;font:13px system-ui,sans-serif}` +
        `th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}` +
        `th{background:#f3f3f3}.null{color:#999;font-style:italic}</style>${nl}</head>${nl}<body>${nl}` +
        `<table>${nl}<thead><tr>${this.meta.columns.map((c) => `<th>${xmlEscape(c.name)}</th>`).join('')}</tr></thead>${nl}<tbody>${nl}`,
    );
  }

  protected row(r: CellValue[]): string {
    const cells = r
      .map((v) => {
        const t = cellText(v);
        return t === null
          ? `<td class="null">${xmlEscape(this.o.nullText || 'NULL')}</td>`
          : `<td>${xmlEscape(t)}</td>`;
      })
      .join('');
    return `<tr>${cells}</tr>${this.nl}`;
  }

  protected override async tail(): Promise<void> {
    await this.out.write(`</tbody>${this.nl}</table>${this.nl}</body>${this.nl}</html>${this.nl}`);
  }
}

/**
 * SQL script: an optional preamble (CREATE TABLE) and INSERTs built by the source driver, so the
 * script runs on the same engine. `insert` turns a row batch into statements.
 */
class SqlWriter implements FileWriter {
  readonly #out: TextOut;
  readonly #nl: string;
  #pending: CellValue[][] = [];

  constructor(
    path: string,
    private readonly o: ExportOptions,
    private readonly insert: (meta: TableMeta, rows: CellValue[][]) => string[],
  ) {
    this.#out = new TextOut(path);
    this.#nl = o.lineEnding === 'crlf' ? '\r\n' : '\n';
  }

  #meta: TableMeta = { name: '', columns: [] };

  async begin(meta: TableMeta, preamble: string[] = []): Promise<void> {
    this.#meta = meta;
    const nl = this.#nl;
    let s = `-- ${meta.name.replace(/[\r\n]/g, ' ')}${nl}`;
    for (const stmt of preamble) s += `${stmt};${nl}${nl}`;
    await this.#out.write(s);
  }

  async rows(rows: CellValue[][]): Promise<void> {
    this.#pending.push(...rows);
    while (this.#pending.length >= this.o.sqlRowsPerInsert) await this.#flush();
  }

  async #flush(): Promise<void> {
    const batch = this.#pending.splice(0, this.o.sqlRowsPerInsert);
    if (!batch.length) return;
    const stmts = this.insert(this.#meta, batch);
    await this.#out.write(stmts.map((s) => `${s};${this.#nl}`).join(''));
  }

  async end(): Promise<void> {
    while (this.#pending.length) await this.#flush();
    await this.#out.write(this.#nl);
  }

  async close(): Promise<void> {
    await this.#out.close();
  }
}

const EXCEL_MAX_ROWS = 1_048_575; // plus the header row

/** Excel sheet names: at most 31 characters, none of []:*?/\ and unique in the workbook. */
export function sheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, '_').slice(0, 31) || 'Sheet';
  let n = base;
  for (let i = 2; taken.has(n.toLowerCase()); i++) {
    const suffix = ` (${i})`;
    n = base.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(n.toLowerCase());
  return n;
}

function excelValue(v: CellValue, c: ResultColumn): ExcelJS.CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    // Decimals become numbers when a double holds them exactly (15 significant digits).
    if ((c.family === 'number' || c.family === 'bigint') && /^-?\d+(\.\d+)?$/.test(v)) {
      const digits = v.replace(/^-/, '').replace('.', '').replace(/^0+/, '');
      if (digits.length <= 15) return Number(v);
    }
    return v;
  }
  return cellText(v);
}

class ExcelWriter implements FileWriter {
  readonly #wb: ExcelJS.stream.xlsx.WorkbookWriter;
  readonly #names = new Set<string>();
  #sheet?: ExcelJS.Worksheet;
  #meta: TableMeta = { name: '', columns: [] };
  #count = 0;

  constructor(
    path: string,
    private readonly o: ExportOptions,
  ) {
    this.#wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path, useStyles: true });
  }

  #newSheet() {
    this.#sheet?.commit();
    this.#sheet = this.#wb.addWorksheet(sheetName(this.#meta.name, this.#names));
    this.#count = 0;
    if (this.o.header) {
      const row = this.#sheet.addRow(this.#meta.columns.map((c) => c.name));
      row.font = { bold: true };
      row.commit();
    }
  }

  async begin(meta: TableMeta): Promise<void> {
    this.#meta = meta;
    this.#newSheet();
  }

  async rows(rows: CellValue[][]): Promise<void> {
    const cols = this.#meta.columns;
    for (const r of rows) {
      if (this.#count >= EXCEL_MAX_ROWS) this.#newSheet();
      this.#sheet!.addRow(r.map((v, i) => excelValue(v, cols[i]!))).commit();
      this.#count++;
    }
  }

  async end(): Promise<void> {
    this.#sheet?.commit();
    this.#sheet = undefined;
  }

  async close(): Promise<void> {
    await this.#wb.commit();
  }
}

export function createWriter(
  format: ExportFormat,
  o: ExportOptions,
  path: string,
  insert: (meta: TableMeta, rows: CellValue[][]) => string[],
): FileWriter {
  switch (format) {
    case 'csv':
      return new DelimitedWriter(path, o, false);
    case 'tsv':
      return new DelimitedWriter(path, o, true);
    case 'json':
      return new JsonWriter(path, o, false);
    case 'jsonl':
      return new JsonWriter(path, o, true);
    case 'xml':
      return new XmlWriter(path, o);
    case 'markdown':
      return new MarkdownWriter(path, o);
    case 'html':
      return new HtmlWriter(path, o);
    case 'sql':
      return new SqlWriter(path, o, insert);
    case 'xlsx':
      return new ExcelWriter(path, o);
  }
}
