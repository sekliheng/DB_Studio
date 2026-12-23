import type { DatabaseDriver, DriverSession } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type CellValue,
  type GenerateSpec,
  type GeneratePreview,
  type JobPreview,
  type TableStructure,
} from '@dbstudio/shared';
import { HttpError } from '../errors.js';
import type { Executor, JobRun } from '../jobs/executor.js';
import { BatchWriter, exec, writableTarget } from '../jobs/load.js';
import { dependencyOrder } from './suggest.js';
import { referenceGroups, RowFactory, type GenColumn, type RefPool } from './values.js';

type SpecTable = GenerateSpec['tables'][number];
/** Referenced rows sampled per referenced table. */
const REF_SAMPLE = 10_000;
const PREVIEW_ROWS = 10;
/** Existing values of a unique column loaded to avoid duplicates. */
const UNIQUE_SAMPLE = 200_000;

const path = (spec: GenerateSpec) => ({ database: spec.database, schema: spec.schema });

interface Prepared {
  t: SpecTable;
  structure: TableStructure;
  columns: GenColumn[];
}

async function prepare(
  spec: GenerateSpec,
  s: DriverSession,
  d: DatabaseDriver,
): Promise<Prepared[]> {
  const out: Prepared[] = [];
  for (const t of spec.tables) {
    const structure = await d.getTableStructure(s, { ...path(spec), name: t.table });
    const columns: GenColumn[] = [];
    for (const [name, gen] of Object.entries(t.columns)) {
      const def = structure.columns.find((c) => c.name === name);
      if (!def)
        throw new HttpError(400, ERROR_CODES.VALIDATION, `${t.table} has no column "${name}"`);
      columns.push({ def, gen });
    }
    if (!columns.some((c) => c.gen.kind !== 'skip'))
      throw new HttpError(400, ERROR_CODES.VALIDATION, `${t.table}: every column is skipped`);
    out.push({ t, structure, columns });
  }
  const order = dependencyOrder(
    out.map((p) => ({
      table: p.t.table,
      dependsOn: p.structure.foreignKeys.map((f) => f.refTable),
      p,
    })),
  );
  return order.map((o) => o.p);
}

/** Single-row SELECT through the driver's query builder (no engine SQL here). */
async function selectRows(
  s: DriverSession,
  d: DatabaseDriver,
  at: { database?: string; schema?: string; name: string },
  columns: { column: string; aggregate?: 'max' }[],
  opts: { distinct?: boolean; limit?: number },
): Promise<CellValue[][]> {
  const sql = d.buildQuery({
    distinct: opts.distinct ?? false,
    tables: [{ id: 't', ...at, x: 0, y: 0 }],
    joins: [],
    columns: columns.map((c, i) => ({
      table: 't',
      ...c,
      alias: c.aggregate ? `v${i}` : undefined,
    })),
    where: [],
    groupBy: [],
    having: [],
    orderBy: [],
    limit: opts.limit,
  });
  return (await s.query(sql)).rows;
}

/** Referenced rows and sequence starts (MAX + 1) for a table, read from the database. */
async function loadContext(spec: GenerateSpec, p: Prepared, s: DriverSession, d: DatabaseDriver) {
  const refs = new Map<string, RefPool>();
  for (const [key, g] of referenceGroups(p.columns)) {
    const rows = await selectRows(
      s,
      d,
      { database: spec.database, schema: g.schema ?? spec.schema, name: g.table },
      g.columns.map((column) => ({ column })),
      { distinct: true, limit: REF_SAMPLE },
    );
    refs.set(key, { columns: g.columns, rows: rows.filter((r) => r.every((v) => v !== null)) });
  }
  const sequenceStart = new Map<string, number>();
  const seqCols = p.columns.filter((c) => c.gen.kind === 'sequence' && c.gen.start == null);
  if (seqCols.length && !p.t.empty) {
    const [row] = await selectRows(
      s,
      d,
      { ...path(spec), name: p.t.table },
      seqCols.map((c) => ({ column: c.def.name, aggregate: 'max' as const })),
      {},
    );
    seqCols.forEach((c, i) => {
      const max = Number(row?.[i]);
      if (Number.isFinite(max) && row?.[i] !== null) sequenceStart.set(c.def.name, max + 1);
    });
  }
  // Existing values of unique columns (up to a limit) so new values do not collide with them.
  const existing = new Map<string, Set<string>>();
  if (!p.t.empty)
    for (const c of p.columns.filter((x) => x.gen.unique && x.gen.kind !== 'sequence')) {
      const rows = await selectRows(
        s,
        d,
        { ...path(spec), name: p.t.table },
        [{ column: c.def.name }],
        { distinct: true, limit: UNIQUE_SAMPLE },
      );
      existing.set(c.def.name, new Set(rows.map((r) => String(r[0]))));
    }
  return { refs, sequenceStart, existing };
}

const tableSeed = (spec: GenerateSpec, i: number) =>
  spec.seed == null ? undefined : spec.seed + i;

/** Sample rows per table without writing anything (parents' samples are not referenced). */
export async function previewRows(
  spec: GenerateSpec,
  s: DriverSession,
  d: DatabaseDriver,
): Promise<GeneratePreview> {
  const prepared = await prepare(spec, s, d);
  const tables: GeneratePreview['tables'] = [];
  for (const [i, p] of prepared.entries()) {
    const ctx = await loadContext(spec, p, s, d);
    const f = new RowFactory(d.engine, p.columns, {
      seed: tableSeed(spec, i),
      ...ctx,
      placeholders: true,
    });
    const rows: GeneratePreview['tables'][number]['rows'] = [];
    for (let r = 0; r < Math.min(PREVIEW_ROWS, p.t.rows); r++)
      rows.push(
        f.next().map((v) => (v === null || typeof v !== 'object' ? v : JSON.stringify(v))) as never,
      );
    tables.push({ table: p.t.table, columns: f.names, rows });
  }
  return { tables };
}

export const generateExecutor: Executor<GenerateSpec> = {
  title(spec) {
    const rows = spec.tables.reduce((n, t) => n + t.rows, 0);
    const what = spec.tables.length === 1 ? spec.tables[0]!.table : `${spec.tables.length} tables`;
    return `Generate ${rows.toLocaleString('en')} rows in ${what}`;
  },
  writes: () => true,

  async preview(ctx, spec) {
    const target = await writableTarget(ctx, spec.connectionId);
    return ctx.session(spec.connectionId, spec.database, async (s, d) => {
      const prepared = await prepare(spec, s, d);
      const statements: string[] = [];
      const warnings: string[] = [];
      for (const [i, p] of prepared.entries()) {
        const table = { ...path(spec), name: p.t.table };
        if (p.t.empty) statements.push(d.buildDeleteAll(table));
        try {
          const c = await loadContext(spec, p, s, d);
          const f = new RowFactory(d.engine, p.columns, { seed: tableSeed(spec, i), ...c });
          const rows = Array.from({ length: Math.min(3, p.t.rows) }, () => f.next());
          statements.push(...d.buildInsertRows(table, f.names, rows, p.structure.columns));
        } catch (err) {
          // A parent generated in the same job has no rows yet: fine at run time.
          warnings.push(`${p.t.table}: ${err instanceof Error ? err.message : String(err)}`);
        }
        warnings.push(`${p.t.table}: ${p.t.rows.toLocaleString('en')} rows`);
      }
      const confirm: JobPreview['confirm'] = [];
      if (target.isProduction) confirm.push('production');
      if (spec.tables.some((t) => t.empty)) confirm.push('destructive');
      return { statements, warnings, confirm };
    });
  },

  async run(ctx: JobRun, spec) {
    await writableTarget(ctx, spec.connectionId);
    await ctx.session(spec.connectionId, spec.database, async (s, d) => {
      const prepared = await prepare(spec, s, d);
      ctx.progress.items = prepared.map((p) => ({
        name: p.t.table,
        status: 'pending',
        rows: 0,
        total: p.t.rows,
      }));
      ctx.progress.total = prepared.reduce((n, p) => n + p.t.rows, 0);
      ctx.changed();
      // Children first when emptying, so foreign keys do not block the deletes.
      for (const p of [...prepared].reverse())
        if (p.t.empty) {
          const n = await exec(ctx, s, [d.buildDeleteAll({ ...path(spec), name: p.t.table })]);
          ctx.log('info', `${p.t.table}: deleted ${n} rows`);
        }
      for (const [i, p] of prepared.entries()) {
        const item = ctx.progress.items[i]!;
        item.status = 'running';
        ctx.changed();
        try {
          const c = await loadContext(spec, p, s, d);
          const f = new RowFactory(d.engine, p.columns, { seed: tableSeed(spec, i), ...c });
          const table = { ...path(spec), name: p.t.table };
          const writer = new BatchWriter(
            ctx,
            s,
            {
              continueOnError: spec.continueOnError,
              maxErrors: 1000,
              transactional: d.capabilities.transactions,
            },
            async (rows) => {
              await exec(ctx, s, d.buildInsertRows(table, f.names, rows, p.structure.columns));
            },
            (row) =>
              JSON.stringify(Object.fromEntries(f.names.map((n, j) => [n, row[j]]))).slice(0, 2000),
          );
          for (let done = 0; done < p.t.rows;) {
            if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
            const n = Math.min(spec.batchSize, p.t.rows - done);
            const rows = Array.from({ length: n }, () => f.next());
            const ok = await writer.write(rows);
            done += n;
            item.rows += ok;
            item.failed = (item.failed ?? 0) + (n - ok);
            ctx.progress.done += ok;
            ctx.changed();
          }
          ctx.progress.failed += writer.failed;
          item.status = item.failed ? 'failed' : 'done';
          ctx.log('info', `${p.t.table}: inserted ${item.rows} rows`);
        } catch (err) {
          item.status = 'failed';
          item.error = err instanceof Error ? err.message : String(err);
          ctx.changed();
          if (!spec.continueOnError || ctx.signal.aborted) throw err;
          ctx.progress.failed++;
          ctx.log('error', `${p.t.table}: ${item.error}`);
        }
        ctx.changed();
      }
    });
  },
};
