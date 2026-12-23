import { stat } from 'node:fs/promises';
import {
  toGeneric,
  type DatabaseDriver,
  type DriverSession,
  type GenericKind,
} from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type ColumnDef,
  type Engine,
  type ImportSpec,
  type JobPreview,
  type RowChange,
  type TableStructure,
  type WriteValue,
} from '@dbstudio/shared';
import { splitStatements, type Dialect } from '@dbstudio/sql-tools';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { Executor, JobRun } from './executor.js';
import { openRecords, openText, type RawValue } from './formats/readers.js';
import { convertValue } from './formats/values.js';
import { BatchWriter, exec, writableTarget } from './load.js';

const PREVIEW_ROWS = 3;

function targetTable(spec: ImportSpec) {
  return { database: spec.target.database, schema: spec.target.schema, name: spec.target.table };
}

/** The table to create for a "new table" import. */
export function newTableStructure(spec: ImportSpec): TableStructure {
  const create = spec.target.create!;
  return {
    ...targetTable(spec),
    columns: create.columns as ColumnDef[],
    primaryKey: create.primaryKey?.length ? { columns: create.primaryKey } : undefined,
    indexes: [],
    foreignKeys: [],
    uniques: [],
    checks: [],
    triggers: [],
    options: {},
  };
}

interface Plan {
  structure: TableStructure;
  /** Mapped target columns, in mapping order, with the source field index of each. */
  targets: { def: ColumnDef; kind: GenericKind; source: number }[];
  key: string[];
  warnings: string[];
}

function plan(spec: ImportSpec, engine: Engine, structure: TableStructure, fields: string[]): Plan {
  const warnings: string[] = [];
  const cols = new Map(structure.columns.map((c) => [c.name, c]));
  const targets = spec.mapping.map((m) => {
    const def = cols.get(m.target);
    if (!def)
      throw new HttpError(400, ERROR_CODES.VALIDATION, `The table has no column "${m.target}"`);
    const source = fields.indexOf(m.source);
    if (source < 0)
      throw new HttpError(400, ERROR_CODES.VALIDATION, `The file has no field "${m.source}"`);
    return { def, kind: toGeneric(engine, def).kind, source };
  });
  if (!targets.length)
    throw new HttpError(400, ERROR_CODES.VALIDATION, 'Map at least one field to a column');
  const mapped = new Set(targets.map((t) => t.def.name));
  const key = spec.key.length ? spec.key : (structure.primaryKey?.columns ?? []);
  if (spec.mode === 'update' || spec.mode === 'upsert' || spec.mode === 'delete') {
    if (!key.length)
      throw new HttpError(400, ERROR_CODES.VALIDATION, 'Choose the key columns that identify rows');
    const missing = key.filter((k) => !mapped.has(k));
    if (missing.length)
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        `Map the key column(s): ${missing.join(', ')}`,
      );
  }
  if (spec.mode !== 'update' && spec.mode !== 'delete')
    for (const c of structure.columns)
      if (
        !mapped.has(c.name) &&
        !c.nullable &&
        (c.defaultValue === undefined || c.defaultValue === null) &&
        !c.autoIncrement &&
        !c.identity &&
        !c.generated
      )
        warnings.push(`Column "${c.name}" is required but no field is mapped to it`);
  return { structure, targets, key, warnings };
}

/** Statements for a batch of converted rows, per import mode. */
function changesFor(spec: ImportSpec, p: Plan, rows: WriteValue[][]): RowChange[] {
  const names = p.targets.map((t) => t.def.name);
  const keySet = new Set(p.key);
  return rows.map((r) => {
    const all: Record<string, WriteValue> = {};
    names.forEach((n, i) => (all[n] = r[i] ?? null));
    const key: Record<string, WriteValue> = {};
    const values: Record<string, WriteValue> = {};
    for (const [n, v] of Object.entries(all)) (keySet.has(n) ? key : values)[n] = v;
    if (spec.mode === 'delete') return { kind: 'delete', key };
    if (spec.mode === 'update' || spec.mode === 'upsert') return { kind: 'update', key, values };
    return { kind: 'insert', values: all };
  });
}

function rowStatements(
  spec: ImportSpec,
  p: Plan,
  driver: DatabaseDriver,
  rows: WriteValue[][],
): string[] {
  const table = targetTable(spec);
  if (spec.mode === 'append' || spec.mode === 'copy')
    return driver.buildInsertRows(
      table,
      p.targets.map((t) => t.def.name),
      rows,
      p.structure.columns,
    );
  return driver.buildRowChanges(table, changesFor(spec, p, rows), p.structure.columns);
}

const convert = (spec: ImportSpec, p: Plan, raw: RawValue[]): WriteValue[] =>
  p.targets.map((t) => convertValue(raw[t.source] ?? null, t.kind, spec.options));

async function structureFor(
  spec: ImportSpec,
  session: DriverSession,
  driver: DatabaseDriver,
  creating: boolean,
): Promise<TableStructure> {
  if (creating) return newTableStructure(spec);
  return driver.getTableStructure(session, targetTable(spec));
}

async function previewSql(ctx: JobRun, spec: ImportSpec, path: string): Promise<JobPreview> {
  const conn = await writableTarget(ctx, spec.connectionId);
  const statements: string[] = [];
  const it = openText(path, spec.options.encoding)[Symbol.asyncIterator]();
  let buffer = '';
  while (statements.length < 20) {
    const next = await it.next();
    if (next.done) {
      statements.push(...splitStatements(buffer, conn.engine as Dialect).map((s) => s.sql));
      break;
    }
    buffer += next.value;
    const parts = splitStatements(buffer, conn.engine as Dialect);
    if (parts.length > 1) {
      statements.push(...parts.slice(0, -1).map((s) => s.sql));
      buffer = buffer.slice(parts[parts.length - 1]!.start);
    }
  }
  await it.return?.();
  const { size } = await stat(path);
  return {
    statements: statements.slice(0, 20),
    warnings: [`The script (${size} bytes) runs statement by statement in auto-commit mode`],
    confirm: conn.isProduction ? ['production', 'destructive'] : ['destructive'],
  };
}

async function runSql(ctx: JobRun, spec: ImportSpec, path: string) {
  const conn = await writableTarget(ctx, spec.connectionId);
  const dialect = conn.engine as Dialect;
  ctx.progress.items = [{ name: spec.fileName ?? 'script.sql', status: 'running', rows: 0 }];
  const item = ctx.progress.items[0]!;
  await ctx.session(spec.connectionId, spec.target.database, async (session) => {
    const runOne = async (sql: string) => {
      try {
        await exec(ctx, session, [sql]);
        ctx.progress.done++;
      } catch (err) {
        if (ctx.signal.aborted || !spec.continueOnError) throw err;
        ctx.progress.failed++;
        const e = toApiErrorBody(err);
        ctx.log('error', e.dbError?.message ?? e.message, sql);
        if (ctx.progress.failed >= spec.maxErrors)
          throw new HttpError(
            422,
            ERROR_CODES.DB_ERROR,
            `Stopped after ${ctx.progress.failed} errors`,
          );
      }
      item.rows = ctx.progress.done;
      ctx.changed();
    };
    // Split as the text streams in: every statement but the last one in the buffer is complete.
    let buffer = '';
    for await (const chunk of openText(path, spec.options.encoding)) {
      buffer += chunk;
      const parts = splitStatements(buffer, dialect);
      if (parts.length < 2) continue;
      for (const s of parts.slice(0, -1)) await runOne(s.sql);
      buffer = buffer.slice(parts[parts.length - 1]!.start);
    }
    for (const s of splitStatements(buffer, dialect)) await runOne(s.sql);
  });
  item.status = 'done';
  ctx.log('info', `Ran ${ctx.progress.done} statements (${ctx.progress.failed} failed)`);
}

export const importExecutor: Executor<ImportSpec> = {
  writes: () => true,
  title(spec) {
    return `Import ${spec.fileName ?? spec.format.toUpperCase()} into ${spec.target.table}`;
  },

  async preview(ctx, spec) {
    const file = await ctx.files.get(ctx.user.id, spec.fileId);
    const path = ctx.files.pathOf(file.id);
    if (spec.format === 'sql') return previewSql(ctx, spec, path);
    const conn = await writableTarget(ctx, spec.connectionId);
    const src = await openRecords(path, spec.format, spec.options);
    const sample: RawValue[][] = [];
    for await (const r of src.records) {
      sample.push(r);
      if (sample.length >= PREVIEW_ROWS) break;
    }
    await src.records.return(undefined);
    const creating = Boolean(spec.target.create);
    return ctx.session(spec.connectionId, spec.target.database, async (session, driver) => {
      const structure = await structureFor(spec, session, driver, creating);
      const p = plan(spec, conn.engine as Engine, structure, src.fields);
      const statements: string[] = [];
      if (creating) statements.push(...driver.buildCreateTable(structure));
      if (spec.mode === 'copy') statements.push(driver.buildDeleteAll(targetTable(spec)));
      statements.push(
        ...rowStatements(
          spec,
          p,
          driver,
          sample.map((r) => convert(spec, p, r)),
        ),
      );
      if (spec.mode === 'upsert') p.warnings.push('Rows the UPDATE does not find are inserted');
      const confirm: JobPreview['confirm'] = [];
      if (conn.isProduction) confirm.push('production');
      if (spec.mode === 'copy' || spec.mode === 'delete') confirm.push('destructive');
      return { statements, warnings: [...p.warnings, ...src.warnings], confirm };
    });
  },

  async run(ctx, spec) {
    const file = await ctx.files.get(ctx.user.id, spec.fileId);
    const path = ctx.files.pathOf(file.id);
    if (spec.format === 'sql') return runSql(ctx, spec, path);
    const conn = await writableTarget(ctx, spec.connectionId);
    const src = await openRecords(path, spec.format, spec.options);
    const item = { name: spec.target.table, status: 'running' as const, rows: 0, failed: 0 };
    ctx.progress.items = [item];
    ctx.changed();
    await ctx.session(spec.connectionId, spec.target.database, async (session, driver) => {
      const creating = Boolean(spec.target.create);
      if (creating) {
        await exec(ctx, session, driver.buildCreateTable(newTableStructure(spec)));
        ctx.log('info', `Created table ${spec.target.table}`);
      }
      const structure = await structureFor(spec, session, driver, false);
      const p = plan(spec, conn.engine as Engine, structure, src.fields);
      for (const w of [...p.warnings, ...src.warnings]) ctx.log('warn', w);
      if (spec.mode === 'copy') {
        const n = await exec(ctx, session, [driver.buildDeleteAll(targetTable(spec))]);
        ctx.log('info', `Deleted ${n} existing rows`);
      }
      const table = targetTable(spec);
      const names = p.targets.map((t) => t.def.name);
      const writer = new BatchWriter(
        ctx,
        session,
        { continueOnError: spec.continueOnError, maxErrors: spec.maxErrors, transactional: true },
        async (rows) => {
          if (spec.mode !== 'upsert') {
            await exec(ctx, session, rowStatements(spec, p, driver, rows));
            return;
          }
          // Upsert: UPDATE each row by key; INSERT the rows it did not find.
          const missing: WriteValue[][] = [];
          const updates = changesFor(spec, p, rows);
          for (let i = 0; i < rows.length; i++) {
            const sql = driver.buildRowChanges(table, [updates[i]!], structure.columns);
            const n = sql.length ? await exec(ctx, session, sql) : 0;
            if (n === 0) missing.push(rows[i]!);
          }
          if (missing.length)
            await exec(
              ctx,
              session,
              driver.buildInsertRows(table, names, missing, structure.columns),
            );
        },
        (row) => JSON.stringify(Object.fromEntries(names.map((n, i) => [n, row[i]]))),
      );
      let batch: WriteValue[][] = [];
      const flush = async () => {
        const ok = await writer.write(batch);
        item.rows += ok;
        item.failed = writer.failed;
        ctx.progress.done += ok;
        ctx.progress.failed = writer.failed;
        ctx.changed();
        batch = [];
      };
      for await (const raw of src.records) {
        if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
        batch.push(convert(spec, p, raw));
        if (batch.length >= spec.batchSize) await flush();
      }
      await flush();
      if (spec.mode !== 'update' && spec.mode !== 'delete') {
        const explicit = p.targets.map((t) => t.def).filter((c) => c.autoIncrement || c.identity);
        if (explicit.length) await exec(ctx, session, driver.buildAfterLoad(table, explicit));
      }
    });
    ctx.log(
      'info',
      `Imported ${ctx.progress.done} rows into ${spec.target.table}${ctx.progress.failed ? ` (${ctx.progress.failed} failed)` : ''}`,
    );
  },
};
