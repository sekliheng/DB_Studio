import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import iconv from 'iconv-lite';
import {
  exportOptionsSchema,
  importFormatOptionsSchema,
  type CellValue,
  type ExportFormat,
  type ResultColumn,
} from '@dbstudio/shared';
import { openRecords, type RawValue } from './readers.js';
import { convertValue, detectFields, parseDate } from './values.js';
import { createWriter, sheetName, xmlName } from './writers.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dbstudio-formats-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const columns: ResultColumn[] = [
  { name: 'id', dataType: 'int', family: 'number' },
  { name: 'name', dataType: 'text', family: 'string' },
  { name: 'price', dataType: 'numeric', family: 'number' },
  { name: 'note', dataType: 'text', family: 'string' },
];
const rows: CellValue[][] = [
  [1, 'Ana, "the" first', '9.50', null],
  [2, 'Line\nbreak', '12', 'x<y & z'],
  [3, 'Zoë', '0.1', ''],
];

async function exportTo(format: ExportFormat, opts = {}) {
  const path = join(dir, `out-${format}-${Math.random().toString(36).slice(2)}`);
  const w = createWriter(format, exportOptionsSchema.parse(opts), path, (_m, r) => [
    `INSERT ${r.length}`,
  ]);
  await w.begin({ name: 'items', columns }, ['CREATE TABLE items (id int)']);
  await w.rows(rows);
  await w.end();
  await w.close();
  return path;
}

async function readAll(path: string, format: 'csv' | 'tsv' | 'json' | 'xml' | 'xlsx', opts = {}) {
  const src = await openRecords(path, format, importFormatOptionsSchema.parse(opts));
  const out: RawValue[][] = [];
  for await (const r of src.records) out.push(r);
  return { fields: src.fields, rows: out, sheets: src.sheets };
}

describe('export writers and import readers round trip', () => {
  it('CSV keeps quotes, delimiters and line breaks', async () => {
    const path = await exportTo('csv', { nullText: '' });
    const text = await readFile(path, 'utf8');
    expect(text.split('\n')[1]).toBe('1,"Ana, ""the"" first",9.50,');
    const back = await readAll(path, 'csv', { emptyAsNull: false });
    expect(back.fields).toEqual(['id', 'name', 'price', 'note']);
    expect(back.rows[1]).toEqual(['2', 'Line\nbreak', '12', 'x<y & z']);
  });

  it('TSV, JSON and XML read back the same values', async () => {
    const tsv = await readAll(await exportTo('tsv'), 'tsv');
    expect(tsv.rows[2]).toEqual(['3', 'Zoë', '0.1', '']);
    const json = await readAll(await exportTo('json', { jsonPretty: true }), 'json');
    expect(json.rows[0]).toEqual([1, 'Ana, "the" first', '9.50', null]);
    const jsonl = await readAll(await exportTo('jsonl'), 'json');
    expect(jsonl.rows).toHaveLength(3);
    const xml = await readAll(await exportTo('xml'), 'xml');
    expect(xml.fields).toEqual(['id', 'name', 'price', 'note']);
    expect(xml.rows[0]).toEqual(['1', 'Ana, "the" first', '9.50', null]);
    expect(xml.rows[1]?.[3]).toBe('x<y & z');
  });

  it('Excel writes typed cells and reads the chosen sheet', async () => {
    const path = await exportTo('xlsx');
    const back = await readAll(path, 'xlsx');
    expect(back.sheets).toEqual(['items']);
    expect(back.fields).toEqual(['id', 'name', 'price', 'note']);
    expect(back.rows[0]?.slice(0, 3)).toEqual([1, 'Ana, "the" first', 9.5]);
  });

  it('writes SQL, Markdown and HTML', async () => {
    const sql = await readFile(await exportTo('sql', { sqlRowsPerInsert: 2 }), 'utf8');
    expect(sql).toBe('-- items\nCREATE TABLE items (id int);\n\nINSERT 2;\nINSERT 1;\n\n');
    const md = await readFile(await exportTo('markdown'), 'utf8');
    expect(md.split('\n')[3]).toBe('| 2 | Line<br>break | 12 | x<y & z |');
    const html = await readFile(await exportTo('html'), 'utf8');
    expect(html).toContain('<td>x&lt;y &amp; z</td>');
  });

  it('reads JSON at a path, other encodings and header options', async () => {
    const p = join(dir, 'nested.json');
    await writeFile(
      p,
      JSON.stringify({
        data: {
          items: [
            { a: 1, b: { c: 2 } },
            { a: 2, d: 'x' },
          ],
        },
      }),
    );
    const back = await readAll(p, 'json', { jsonPath: 'data.items' });
    expect(back.fields).toEqual(['a', 'b', 'd']);
    expect(back.rows).toEqual([
      [1, '{"c":2}', null],
      [2, null, 'x'],
    ]);
    const latin = join(dir, 'latin.csv');
    await writeFile(latin, iconv.encode('title\nnotes\nname;city\nRené;Köln\n', 'latin1'));
    const l = await readAll(latin, 'csv', { encoding: 'latin1', delimiter: ';', headerRow: 3 });
    expect(l.fields).toEqual(['name', 'city']);
    expect(l.rows).toEqual([['René', 'Köln']]);
    const noHeader = await readAll(latin, 'csv', {
      encoding: 'latin1',
      headerRow: 0,
      firstDataRow: 4,
      delimiter: ';',
    });
    expect(noHeader.fields).toEqual(['col1', 'col2']);
  });
});

describe('type detection and value conversion', () => {
  const o = importFormatOptionsSchema.parse({});

  it('detects column types from samples', () => {
    const fields = detectFields(
      ['id', 'price', 'when', 'flag', 'zip', 'name'],
      [
        ['1', '1.50', '2025-01-02', 'yes', '01234', 'a'],
        ['22', '3', '2025-01-03 10:00:00', 'no', '99999', ''],
      ],
      o,
    );
    expect(fields.map((f) => f.detected)).toEqual([
      'int64',
      'decimal',
      'datetime',
      'bool',
      'varchar',
      'varchar',
    ]);
    expect(fields[5]?.nullable).toBe(true);
  });

  it('reads dates in the configured order and converts values per target kind', () => {
    expect(parseDate('03/04/2025', 'DMY')).toBe('2025-04-03');
    expect(parseDate('03/04/2025', 'MDY')).toBe('2025-03-04');
    expect(parseDate('2025-1-2 9:05', 'YMD')).toBe('2025-01-02 09:05:00');
    expect(parseDate('hello', 'YMD')).toBeUndefined();
    expect(convertValue('yes', 'bool', o)).toBe(true);
    expect(convertValue(' 12 ', 'int32', o)).toBe('12');
    expect(convertValue('1.234,5', 'decimal', { ...o, decimalComma: true })).toBe('1234.5');
    expect(convertValue('', 'varchar', o)).toBeNull();
    expect(convertValue(5, 'varchar', o)).toBe('5');
    expect(convertValue('0xCAFE', 'blob', o)).toEqual({
      $binary: Buffer.from('cafe', 'hex').toString('base64'),
    });
    expect(convertValue(new Date(Date.UTC(2025, 0, 2)), 'date', o)).toBe('2025-01-02');
  });

  it('sanitizes XML element and Excel sheet names', () => {
    expect(xmlName('first name')).toBe('first_name');
    expect(xmlName('1st')).toBe('_1st');
    const taken = new Set<string>();
    expect(sheetName('a/b', taken)).toBe('a_b');
    expect(sheetName('A/B', taken)).toBe('A_B (2)');
  });
});
