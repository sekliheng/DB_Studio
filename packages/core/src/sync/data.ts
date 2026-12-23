import { toGeneric, type DatabaseDriver, type DriverSession } from '@dbstudio/drivers';
import {
  DATA_SYNC_SAMPLE_LIMIT,
  ERROR_CODES,
  type CellValue,
  type ColumnDef,
  type DataSyncResult,
  type DataSyncSpec,
  type DataSyncTableResult,
  type FilterNode,
  type JobPreview,
  type TableStructure,
  type WriteValue,
} from '@dbstudio/shared';
import type { Dialect } from '@dbstudio/sql-tools';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { Executor, JobRun } from '../jobs/executor.js';
import { exec, writableTarget } from '../jobs/load.js';
import { transferValue } from '../jobs/transfer.js';
import { orderTables, pathOf } from './objects.js';
import { ScriptFile } from './script-file.js';
import { rowKey, sameValue } from './values.js';

/**
 * Data sync: rows are matched by the source table's primary key. Source rows are read in key
 * order in chunks and looked up on the target by key (and the other way round for deletes), so
 * memory stays bounded and both engines may sort text differently. Changes are written to a
 * script file and, when applying, run on the target batch by batch.
 */

type SpecTable = DataSyncSpec['tables'][number];

interface TablePlan {
  t: SpecTable;
  name: string;
  targetName: string;
  body: TableStructure;
  /** Target columns written, by name. */
  dstColumns: ColumnDef[];
  columns: string[];
  key: string[];
  kinds: ReturnType<typeof toGeneric>['kind'][];
  result: DataSyncTableResult;
}

/** Receives the statements for each batch of changes. */
type Sink = (statements: string[], kind: 'insert' | 'update' | 'delete') => Promise<void>;

/** Thrown by the preview sink once it has enough statements. */
class PreviewFull extends Error {}

/** Rows looked up on the other side per query (composite keys use smaller groups). */
const chunkSize = (spec: DataSyncSpec, keyCols: number) =>
  Math.min(spec.batchSize, keyCols === 1 ? 500 : 100);

function keyFilter(key: string[], rows: CellValue[][]): FilterNode {
  const text = (v: CellValue) =>
    typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
  if (key.length === 1)
    return { kind: 'cond', column: key[0]!, op: 'in', values: rows.map((r) => text(r[0]!)) };
  return {
    kind: 'group',
    op: 'or',
    children: rows.map((r) => ({
      kind: 'group' as const,
      op: 'and' as const,
      children: key.map((c, i) => ({
        kind: 'cond' as const,
        column: c,
        op: 'eq' as const,
        value: text(r[i]!),
      })),
    })),
  };
}

async function prepare(
  spec: DataSyncSpec,
  srcS: DriverSession,
  src: DatabaseDriver,
  dstS: DriverSession,
  dst: DatabaseDriver,
): Promise<TablePlan[]> {
  const existing = new Set(
    (await dst.listObjects(dstS, pathOf(spec.target), 'table')).map((o) => o.name),
  );
  const plans: TablePlan[] = [];
  for (const t of spec.tables) {
    const targetName = t.targetName || t.name;
    const result: DataSyncTableResult = {
      name: t.name,
      targetName,
      inserts: 0,
      updates: 0,
      deletes: 0,
      identical: 0,
      samples: [],
    };
    const body = await src.getTableStructure(srcS, { ...pathOf(spec.source), name: t.name });
    const plan: TablePlan = {
      t,
      name: t.name,
      targetName,
      body,
      dstColumns: [],
      columns: [],
      key: body.primaryKey?.columns ?? [],
      kinds: [],
      result,
    };
    plans.push(plan);
    if (!existing.has(targetName)) {
      result.skipped = 'The table does not exist on the target';
      continue;
    }
    if (!plan.key.length) {
      result.skipped = 'The source table has no primary key';
      continue;
    }
    const target = await dst.getTableStructure(dstS, { ...pathOf(spec.target), name: targetName });
    const dstCols = new Map(target.columns.filter((c) => !c.generated).map((c) => [c.name, c]));
    const missingKey = plan.key.filter((k) => !dstCols.has(k));
    if (missingKey.length) {
      result.skipped = `The target has no key column ${missingKey.join(', ')}`;
      continue;
    }
    // Key columns first, then the other columns both sides have.
    const rest = body.columns
      .filter((c) => !c.generated && !plan.key.includes(c.name) && dstCols.has(c.name))
      .map((c) => c.name);
    plan.columns = [...plan.key, ...rest];
    plan.dstColumns = target.columns;
    plan.kinds = plan.columns.map((n) => toGeneric(dst.engine, dstCols.get(n)!).kind);
  }
  return orderTables(plans);
}

const record = (names: string[], row: CellValue[], from = 0, to = names.length) =>
  Object.fromEntries(names.slice(from, to).map((n, i) => [n, row[from + i]!]));

/** Inserts and updates for one table. */
async function upsertPass(
  ctx: JobRun,
  spec: DataSyncSpec,
  p: TablePlan,
  srcS: DriverSession,
  src: DatabaseDriver,
  dstS: DriverSession,
  dst: DatabaseDriver,
  sink: Sink,
) {
  const k = p.key.length;
  const target = { ...pathOf(spec.target), name: p.targetName };
  const size = chunkSize(spec, k);
  const sql = src.buildSelect({
    table: { ...pathOf(spec.source), name: p.name },
    columns: p.columns,
    sort: p.key.map((column) => ({ column, dir: 'asc' as const })),
  });
  const item = ctx.progress.items.find((i) => i.name === p.name)!;
  const write = (v: CellValue, i: number): WriteValue => transferValue(v, p.kinds[i]!);
  let chunk: CellValue[][] = [];
  const flush = async () => {
    if (!chunk.length) return;
    const rows = chunk;
    chunk = [];
    const found = await dstS.query(
      dst.buildSelect({ table: target, columns: p.columns, filter: keyFilter(p.key, rows) }),
      [],
      { signal: ctx.signal },
    );
    const byKey = new Map(found.rows.map((r) => [rowKey(r, k), r]));
    const inserts: WriteValue[][] = [];
    const updates: string[] = [];
    for (const row of rows) {
      const other = byKey.get(rowKey(row, k));
      if (!other) {
        p.result.inserts++;
        if (p.result.samples.length < DATA_SYNC_SAMPLE_LIMIT)
          p.result.samples.push({
            op: 'insert',
            key: record(p.key, row),
            row: record(p.columns, row),
          });
        if (p.t.insert) inserts.push(row.map(write));
        continue;
      }
      const changed: number[] = [];
      for (let i = k; i < p.columns.length; i++)
        if (!sameValue(row[i]!, other[i]!)) changed.push(i);
      if (!changed.length) {
        p.result.identical++;
        continue;
      }
      p.result.updates++;
      if (p.result.samples.length < DATA_SYNC_SAMPLE_LIMIT)
        p.result.samples.push({
          op: 'update',
          key: record(p.key, row),
          changes: Object.fromEntries(changed.map((i) => [p.columns[i]!, [row[i]!, other[i]!]])),
        });
      if (p.t.update)
        updates.push(
          ...dst.buildRowChanges(
            target,
            [
              {
                kind: 'update',
                key: Object.fromEntries(p.key.map((n, i) => [n, write(other[i]!, i)])),
                values: Object.fromEntries(changed.map((i) => [p.columns[i]!, write(row[i]!, i)])),
              },
            ],
            p.dstColumns,
          ),
        );
    }
    if (inserts.length)
      await sink(dst.buildInsertRows(target, p.columns, inserts, p.dstColumns), 'insert');
    if (updates.length) await sink(updates, 'update');
    item.rows += rows.length;
    ctx.progress.done += rows.length;
    ctx.changed();
  };
  for await (const ev of srcS.stream(sql, [], { signal: ctx.signal, batchSize: size })) {
    if (ev.kind !== 'rows') continue;
    for (const r of ev.rows) {
      chunk.push(r as CellValue[]);
      if (chunk.length >= size) await flush();
    }
  }
  await flush();
  if (p.t.insert && p.result.inserts) {
    const identity = p.dstColumns.filter(
      (c) => (c.autoIncrement || c.identity) && p.columns.includes(c.name),
    );
    if (identity.length) await sink(dst.buildAfterLoad(target, identity), 'insert');
  }
}

/** Rows only on the target: deleted. */
async function deletePass(
  ctx: JobRun,
  spec: DataSyncSpec,
  p: TablePlan,
  srcS: DriverSession,
  src: DatabaseDriver,
  dstS: DriverSession,
  dst: DatabaseDriver,
  sink: Sink,
) {
  const k = p.key.length;
  const target = { ...pathOf(spec.target), name: p.targetName };
  const source = { ...pathOf(spec.source), name: p.name };
  const size = chunkSize(spec, k);
  const sql = dst.buildSelect({
    table: target,
    columns: p.key,
    sort: p.key.map((column) => ({ column, dir: 'asc' as const })),
  });
  // Keys to delete are applied after the scan: writing to a table while streaming it can block.
  const gone: CellValue[][] = [];
  let chunk: CellValue[][] = [];
  const flush = async () => {
    if (!chunk.length) return;
    const rows = chunk;
    chunk = [];
    const found = await srcS.query(
      src.buildSelect({ table: source, columns: p.key, filter: keyFilter(p.key, rows) }),
      [],
      { signal: ctx.signal },
    );
    const present = new Set(found.rows.map((r) => rowKey(r, k)));
    for (const r of rows) {
      if (present.has(rowKey(r, k))) continue;
      p.result.deletes++;
      if (p.result.samples.length < DATA_SYNC_SAMPLE_LIMIT)
        p.result.samples.push({ op: 'delete', key: record(p.key, r) });
      if (p.t.delete) gone.push(r);
    }
  };
  for await (const ev of dstS.stream(sql, [], { signal: ctx.signal, batchSize: size })) {
    if (ev.kind !== 'rows') continue;
    for (const r of ev.rows) {
      chunk.push(r as CellValue[]);
      if (chunk.length >= size) await flush();
    }
  }
  await flush();
  for (let i = 0; i < gone.length; i += size)
    await sink(
      dst.buildRowChanges(
        target,
        gone.slice(i, i + size).map((r) => ({ kind: 'delete' as const, key: record(p.key, r) })),
        p.dstColumns,
      ),
      'delete',
    );
}

/** Compares every table; inserts and updates parents first, deletes children first. */
async function compareAll(ctx: JobRun, spec: DataSyncSpec, sink: Sink): Promise<DataSyncResult> {
  return ctx.session(
    spec.source.connectionId,
    spec.source.database,
    (srcS, src) =>
      ctx.session(
        spec.target.connectionId,
        spec.target.database,
        async (dstS, dst) => {
          const plans = await prepare(spec, srcS, src, dstS, dst);
          ctx.progress.items = plans.map((p) => ({
            name: p.name,
            status: p.result.skipped ? 'skipped' : 'pending',
            rows: 0,
          }));
          ctx.changed();
          const active = plans.filter((p) => !p.result.skipped);
          for (const p of plans)
            if (p.result.skipped) ctx.log('warn', `${p.name}: ${p.result.skipped}`);
          for (const p of active) {
            const item = ctx.progress.items.find((i) => i.name === p.name)!;
            item.status = 'running';
            ctx.changed();
            await upsertPass(ctx, spec, p, srcS, src, dstS, dst, sink);
          }
          for (const p of [...active].reverse()) {
            await deletePass(ctx, spec, p, srcS, src, dstS, dst, sink);
            const item = ctx.progress.items.find((i) => i.name === p.name)!;
            item.status = 'done';
            ctx.log(
              'info',
              `${p.name}: ${p.result.inserts} to insert, ${p.result.updates} to update, ${p.result.deletes} to delete, ${p.result.identical} identical`,
            );
            ctx.changed();
          }
          return { applied: spec.apply, tables: plans.map((p) => p.result) };
        },
        'target',
      ),
    'source',
  );
}

/** Runs each batch of changes in a transaction; with continueOnError, failed statements are logged and skipped. */
function applier(
  ctx: JobRun,
  spec: DataSyncSpec,
  withTarget: <T>(fn: (s: DriverSession) => Promise<T>) => Promise<T>,
): Sink {
  const tx = (stmts: string[]) =>
    withTarget(async (s) => {
      await s.beginTransaction();
      try {
        await exec(ctx, s, stmts);
        await s.commit();
      } catch (err) {
        await s.rollback().catch(() => undefined);
        throw err;
      }
    });
  return async (statements) => {
    try {
      await tx(statements);
      return;
    } catch (err) {
      if (!spec.continueOnError || ctx.signal.aborted) throw err;
    }
    for (const stmt of statements) {
      try {
        await tx([stmt]);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        ctx.progress.failed++;
        const e = toApiErrorBody(err);
        ctx.log('error', e.dbError?.message ?? e.message, stmt);
      }
    }
  };
}

export const dataSyncExecutor: Executor<DataSyncSpec> = {
  title(spec) {
    const n = spec.tables.length;
    const what = n === 1 ? spec.tables[0]!.name : `${n} tables`;
    return `${spec.apply ? 'Data sync' : 'Data compare'} ${what}`;
  },
  writes: (spec) => spec.apply,

  async preview(ctx, spec) {
    const confirm: JobPreview['confirm'] = [];
    const warnings: string[] = [];
    if (spec.apply) {
      const target = await writableTarget(ctx, spec.target.connectionId);
      if (target.isProduction) confirm.push('production');
      if (spec.tables.some((t) => t.delete)) confirm.push('destructive');
    }
    // The first statements of the sync script, from a comparison cut short.
    const statements: string[] = [];
    const sink: Sink = async (stmts) => {
      statements.push(...stmts);
      if (statements.length >= 50) throw new PreviewFull();
    };
    try {
      const r = await compareAll(ctx, spec, sink);
      for (const t of r.tables) if (t.skipped) warnings.push(`${t.name}: ${t.skipped}`);
    } catch (err) {
      if (!(err instanceof PreviewFull)) throw err;
      warnings.push(
        'Only the first statements are shown; the full script is written when the job runs',
      );
    }
    return { statements: statements.slice(0, 50), warnings, confirm };
  },

  async run(ctx, spec) {
    if (spec.apply) await writableTarget(ctx, spec.target.connectionId);
    const conn = await ctx.connections.get(ctx.user.id, spec.target.connectionId);
    const script = new ScriptFile(ctx, conn.engine as Dialect);
    try {
      await script.comment(
        `Data sync script: ${spec.tables.map((t) => t.name).join(', ')}\nGenerated ${new Date().toISOString()}`,
      );
      // The applier uses its own target session, so the comparison's reads are not inside its transactions.
      const apply = spec.apply
        ? applier(ctx, spec, (fn) =>
            ctx.session(spec.target.connectionId, spec.target.database, (s) => fn(s), 'apply'),
          )
        : undefined;
      const result = await compareAll(ctx, spec, async (statements, kind) => {
        await script.statements(statements);
        if (apply) await apply(statements, kind);
      });
      if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
      const name = spec.tables.length === 1 ? spec.tables[0]!.name : 'tables';
      const file = await script.finish(`${name}-data-sync.sql`);
      return { fileId: file.id, result: { dataSync: result } };
    } catch (err) {
      await script.discard();
      throw err;
    }
  },
};
