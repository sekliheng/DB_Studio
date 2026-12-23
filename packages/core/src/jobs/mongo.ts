import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { relaxMongo } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  importFormatOptionsSchema,
  parseMongo,
  type MongoExportSpec,
  type MongoImportSpec,
} from '@dbstudio/shared';
import { HttpError } from '../errors.js';
import { mongoOf } from '../routes/nosql.js';
import type { Executor } from './executor.js';
import { splitDocuments } from './formats/json-docs.js';
import { openRecords, openText, type RawValue } from './formats/readers.js';

type Doc = Record<string, unknown>;

/** Documents read to find the columns of a CSV file. */
const COLUMN_SAMPLE = 5000;
const BATCH_DOCS = 500;
const BATCH_CHARS = 8 * 1024 * 1024;

/** One CSV cell: plain text for simple values, JSON for objects and arrays. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let t: string;
  if (typeof v !== 'object') t = String(v);
  else {
    const keys = Object.keys(v);
    const x = (v as Doc)[keys[0] ?? ''];
    t =
      keys.length === 1 && /^\$(oid|date|numberLong|numberDecimal|numberDouble)$/.test(keys[0]!)
        ? typeof x === 'string'
          ? x
          : JSON.stringify(x)
        : JSON.stringify(v);
  }
  return /[",\r\n]|^\s|\s$/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
}

/** The value a CSV cell stands for: what csvCell wrote, or what a person would mean. */
export function fromCsv(v: RawValue, field: string): unknown {
  if (v === null || v === '') return undefined;
  if (v instanceof Date) return { $date: v.toISOString() };
  if (typeof v !== 'string') return v;
  if (field === '_id' && /^[0-9a-f]{24}$/i.test(v)) return { $oid: v };
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(v)) {
    const n = Number(v);
    // Codes such as 007 and numbers that would lose digits are kept.
    if (String(n) === v) return n;
    return /^-?\d{1,18}$/.test(v) ? { $numberLong: v } : v;
  }
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v)) return { $date: v };
  if (/^[[{]/.test(v)) {
    try {
      return JSON.parse(v) as unknown;
    } catch {
      return v;
    }
  }
  return v;
}

export const mongoExportExecutor: Executor<MongoExportSpec> = {
  writes: () => false,
  title: (spec) => `Export ${spec.collection} to ${spec.format.toUpperCase()}`,

  async preview(ctx, spec) {
    const text = await ctx.session(spec.connectionId, undefined, async (_s, d) =>
      mongoOf(d)
        .queryText({ ...spec, skip: 0, limit: 0 })
        .replace(/\.limit\(0\)$/, ''),
    );
    return { statements: [text], warnings: [], confirm: [] };
  },

  async run(ctx, spec) {
    const work = ctx.files.tempPath(ctx.id);
    await mkdir(work, { recursive: true });
    const name = `${spec.fileName ?? spec.collection}.${spec.format === 'ndjson' ? 'jsonl' : spec.format}`;
    const path = join(work, 'out');
    const out = createWriteStream(path);
    let failure: unknown;
    out.on('error', (err) => (failure = err));
    const write = async (text: string) => {
      if (failure) throw failure as Error;
      if (!out.write(text)) await once(out, 'drain');
    };
    try {
      return await ctx.session(spec.connectionId, undefined, async (s, d) => {
        const ops = mongoOf(d);
        ctx.progress.total = await ops.count(s, spec).catch(() => undefined);
        const item = { name: spec.collection, status: 'running' as const, rows: 0 };
        ctx.progress.items = [item];
        ctx.changed();

        // CSV needs its columns first: the fields of the first documents, in order of appearance.
        let columns: string[] = [];
        const extra = new Set<string>();
        let held: Doc[] = [];
        const csvLine = (doc: Doc) => {
          for (const k of Object.keys(doc)) if (!columns.includes(k)) extra.add(k);
          return `${columns.map((c) => csvCell(doc[c])).join(',')}\n`;
        };
        const startCsv = async () => {
          columns = [...new Set(held.flatMap((x) => Object.keys(x)))];
          await write(`${columns.map(csvCell).join(',')}\n`);
          for (const x of held) await write(csvLine(x));
          held = [];
        };

        if (spec.format === 'json') await write('[');
        for await (const raw of ops.documents(s, spec)) {
          if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
          const doc = (spec.canonical && spec.format !== 'csv' ? raw : relaxMongo(raw)) as Doc;
          const n = ctx.progress.done++;
          if (spec.format === 'json') await write(`${n ? ',' : ''}\n${JSON.stringify(doc)}`);
          else if (spec.format === 'ndjson') await write(`${JSON.stringify(doc)}\n`);
          else if (n < COLUMN_SAMPLE) {
            held.push(doc);
            if (held.length === COLUMN_SAMPLE) await startCsv();
          } else await write(csvLine(doc));
          item.rows = ctx.progress.done;
          if (n % 500 === 0) ctx.changed();
        }
        if (spec.format === 'json') await write('\n]\n');
        if (held.length) await startCsv();
        out.end();
        await once(out, 'close');
        if (extra.size)
          ctx.log(
            'warn',
            `Fields that first appear after ${COLUMN_SAMPLE} documents are not in the file: ${[...extra].slice(0, 20).join(', ')}. Export as JSON to keep them.`,
          );
        const file = await ctx.files.adopt(ctx.user.id, name, path);
        ctx.log('info', `Exported ${ctx.progress.done} documents to ${file.name}`);
        return { fileId: file.id };
      });
    } finally {
      out.destroy();
      await rm(work, { recursive: true, force: true });
    }
  },
};

/** Documents of an uploaded file, with the number of each for error messages. */
async function* readDocuments(path: string, format: MongoImportSpec['format']) {
  if (format !== 'csv') {
    let n = 0;
    for await (const text of splitDocuments(openText(path, 'utf-8'))) {
      n++;
      let doc: unknown;
      try {
        doc = JSON.parse(text);
      } catch {
        try {
          doc = parseMongo(text);
        } catch (err) {
          throw new HttpError(
            400,
            ERROR_CODES.VALIDATION,
            `Document ${n}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      yield { doc: doc as Doc, size: text.length };
    }
    return;
  }
  const src = await openRecords(
    path,
    'csv',
    // Empty cells and text are kept as they are; fromCsv decides.
    importFormatOptionsSchema.parse({ trim: false }),
  );
  for await (const row of src.records) {
    const doc: Doc = {};
    let size = 0;
    src.fields.forEach((f, i) => {
      const v = fromCsv(row[i] ?? null, f);
      if (v !== undefined) doc[f] = v;
      size += String(row[i] ?? '').length;
    });
    yield { doc, size };
  }
}

export const mongoImportExecutor: Executor<MongoImportSpec> = {
  writes: () => true,
  title: (spec) => `Import into ${spec.collection}`,

  async preview(ctx, spec) {
    const conn = await ctx.connections.get(ctx.user.id, spec.connectionId);
    if (conn.readOnly)
      throw new HttpError(403, ERROR_CODES.READ_ONLY, `The connection "${conn.name}" is read-only`);
    const file = await ctx.files.get(ctx.user.id, spec.fileId);
    const docs: Doc[] = [];
    try {
      for await (const { doc } of readDocuments(ctx.files.pathOf(file.id), spec.format)) {
        docs.push(doc);
        if (docs.length === 3) break;
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        `Cannot read the file: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!docs.length)
      throw new HttpError(400, ERROR_CODES.VALIDATION, 'The file holds no documents');
    const statements = await ctx.session(spec.connectionId, undefined, async (_s, d) =>
      mongoOf(d).buildChange({ ...spec, kind: 'insert', docs }),
    );
    return { statements, warnings: [], confirm: conn.isProduction ? ['production'] : [] };
  },

  async run(ctx, spec) {
    const conn = await ctx.connections.get(ctx.user.id, spec.connectionId);
    if (conn.readOnly)
      throw new HttpError(403, ERROR_CODES.READ_ONLY, `The connection "${conn.name}" is read-only`);
    const file = await ctx.files.get(ctx.user.id, spec.fileId);
    const item = { name: spec.collection, status: 'running' as const, rows: 0, failed: 0 };
    ctx.progress.items = [item];
    await ctx.session(spec.connectionId, undefined, async (s, d) => {
      const ops = mongoOf(d);
      let batch: Doc[] = [];
      let size = 0;
      const flush = async () => {
        if (!batch.length) return;
        const r = await ops.insertBatch(s, spec, batch);
        item.rows += r.inserted;
        item.failed += r.errors.length;
        ctx.progress.done += r.inserted;
        ctx.progress.failed += r.errors.length;
        for (const e of r.errors.slice(0, 20)) ctx.log('error', e);
        ctx.changed();
        batch = [];
        size = 0;
      };
      for await (const x of readDocuments(ctx.files.pathOf(file.id), spec.format)) {
        if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
        batch.push(x.doc);
        size += x.size;
        if (batch.length === BATCH_DOCS || size > BATCH_CHARS) await flush();
      }
      await flush();
    });
    ctx.log('info', `Imported ${ctx.progress.done} documents into ${spec.collection}`);
  },
};
