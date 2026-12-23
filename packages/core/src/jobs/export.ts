import { mkdir, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import yazl from 'yazl';
import { ERROR_CODES, type CellValue, type ExportSpec, type ResultColumn } from '@dbstudio/shared';
import { classifyStatement, isWrite, splitStatements, type Dialect } from '@dbstudio/sql-tools';
import type { DatabaseDriver, DriverSession, TableStructure } from '@dbstudio/drivers';
import { HttpError } from '../errors.js';
import type { Executor, JobRun } from './executor.js';
import {
  createWriter,
  EXTENSIONS,
  MULTI_TABLE_FORMATS,
  type FileWriter,
} from './formats/writers.js';

const BATCH = 1000;

/** Where one source's rows come from. */
interface Part {
  name: string;
  sql: string;
  /** Table structure, for SQL scripts (INSERT column types, CREATE TABLE). */
  table?: { database?: string; schema?: string; name: string };
}

function parts(spec: ExportSpec, driver: DatabaseDriver): Part[] {
  if (spec.source.kind === 'query') {
    return [{ name: spec.source.name, sql: spec.source.sql }];
  }
  return spec.source.tables.map((t) => {
    const table = { database: spec.database, schema: t.schema ?? spec.schema, name: t.name };
    return {
      name: t.name,
      table,
      sql: driver.buildSelect({
        table,
        columns: t.columns,
        filter: t.filter,
        where: t.where,
        sort: t.sort,
      }),
    };
  });
}

/** A query export runs one read-only statement; writes are refused. */
function checkQuery(spec: ExportSpec, engine: string) {
  if (spec.source.kind !== 'query') return;
  const stmts = splitStatements(spec.source.sql, engine as Dialect);
  if (stmts.length !== 1)
    throw new HttpError(400, ERROR_CODES.VALIDATION, 'Export one query statement at a time');
  if (isWrite(classifyStatement(stmts[0]!.sql, engine as Dialect)))
    throw new HttpError(400, ERROR_CODES.READ_ONLY, 'Only queries that read data can be exported');
}

function fileBase(spec: ExportSpec): string {
  if (spec.fileName) return spec.fileName;
  if (spec.source.kind === 'query') return spec.source.name;
  return spec.source.tables.length === 1 ? spec.source.tables[0]!.name : 'export';
}

async function streamPart(
  ctx: JobRun,
  session: DriverSession,
  part: Part,
  open: (columns: ResultColumn[]) => Promise<FileWriter>,
): Promise<{ rows: number; writer?: FileWriter }> {
  let writer: FileWriter | undefined;
  let rows = 0;
  const item = ctx.progress.items.find((i) => i.name === part.name)!;
  item.status = 'running';
  ctx.changed();
  for await (const ev of session.stream(part.sql, [], { signal: ctx.signal, batchSize: BATCH })) {
    if (ev.kind === 'columns') writer = await open(ev.columns);
    else if (ev.kind === 'rows') {
      await writer!.rows(ev.rows as CellValue[][]);
      rows += ev.rows.length;
      item.rows = rows;
      ctx.progress.done += ev.rows.length;
      ctx.changed();
    }
  }
  // A statement that returned no result set still produces an (empty) file.
  writer ??= await open([]);
  await writer.end();
  item.status = 'done';
  ctx.changed();
  return { rows, writer };
}

export const exportExecutor: Executor<ExportSpec> = {
  writes: () => false,
  title(spec) {
    const what =
      spec.source.kind === 'query'
        ? spec.source.name
        : spec.source.tables.length === 1
          ? spec.source.tables[0]!.name
          : `${spec.source.tables.length} tables`;
    return `Export ${what} to ${spec.format.toUpperCase()}`;
  },

  async preview(ctx, spec) {
    const conn = await ctx.connections.get(ctx.user.id, spec.connectionId);
    checkQuery(spec, conn.engine);
    const statements = await ctx.session(spec.connectionId, spec.database, async (_s, d) =>
      parts(spec, d).map((p) => p.sql),
    );
    return { statements, warnings: [], confirm: [] };
  },

  async run(ctx, spec) {
    const conn = await ctx.connections.get(ctx.user.id, spec.connectionId);
    checkQuery(spec, conn.engine);
    const ext = EXTENSIONS[spec.format];
    const base = fileBase(spec);
    const work = ctx.files.tempPath(ctx.id);
    await mkdir(work, { recursive: true });
    try {
      return await ctx.session(spec.connectionId, spec.database, async (session, driver) => {
        const list = parts(spec, driver);
        ctx.progress.items = list.map((p) => ({ name: p.name, status: 'pending', rows: 0 }));
        ctx.changed();
        const o = spec.options;

        const structureOf = async (p: Part): Promise<TableStructure | undefined> =>
          p.table ? driver.getTableStructure(session, p.table) : undefined;

        /** INSERTs for an SQL script, aimed at the same table (or the query's name). */
        const inserter =
          (p: Part, structure?: TableStructure) =>
          (meta: { columns: ResultColumn[] }, rows: CellValue[][]) =>
            driver.buildInsertRows(
              p.table ?? { name: p.name },
              meta.columns.map((c) => c.name),
              rows,
              structure?.columns,
            );

        if (MULTI_TABLE_FORMATS.has(spec.format) || list.length === 1) {
          const out = join(work, `${base}.${ext}`);
          let current: { part: Part; structure?: TableStructure } | undefined;
          const writer = createWriter(spec.format, o, out, (meta, rows) =>
            inserter(current!.part, current!.structure)(meta, rows),
          );
          for (const p of list) {
            const structure = spec.format === 'sql' ? await structureOf(p) : undefined;
            current = { part: p, structure };
            const preamble =
              spec.format === 'sql' && o.sqlCreate && structure
                ? driver.buildCreateTable(structure)
                : [];
            await streamPart(ctx, session, p, async (columns) => {
              await writer.begin({ name: p.name, columns }, preamble);
              return writer;
            });
          }
          await writer.close();
          const file = await ctx.files.adopt(ctx.user.id, `${base}.${ext}`, out);
          ctx.log('info', `Exported ${ctx.progress.done} rows to ${file.name}`);
          return { fileId: file.id };
        }

        // One file per table, zipped.
        const zip = new yazl.ZipFile();
        const zipPath = join(work, `${base}.zip`);
        const zipOut = createWriteStream(zipPath);
        zip.outputStream.pipe(zipOut);
        const used = new Set<string>();
        for (const p of list) {
          let name = `${p.name}.${ext}`;
          for (let i = 2; used.has(name.toLowerCase()); i++) name = `${p.name}_${i}.${ext}`;
          used.add(name.toLowerCase());
          const path = join(work, `${used.size}.${ext}`);
          const { writer } = await streamPart(ctx, session, p, async (columns) => {
            const w = createWriter(spec.format, o, path, () => []);
            await w.begin({ name: p.name, columns });
            return w;
          });
          await writer!.close();
          zip.addFile(path, name.replace(/[\\/]/g, '_'));
        }
        zip.end();
        await once(zipOut, 'finish');
        const file = await ctx.files.adopt(ctx.user.id, `${base}.zip`, zipPath);
        ctx.log(
          'info',
          `Exported ${ctx.progress.done} rows from ${list.length} tables to ${file.name}`,
        );
        return { fileId: file.id };
      });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  },
};
