import {
  mapColumnType,
  toGeneric,
  type DatabaseDriver,
  type DriverSession,
  type GenericKind,
} from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type CellValue,
  type ColumnDef,
  type Engine,
  type JobPreview,
  type TableStructure,
  type TransferSpec,
  type WriteValue,
} from '@dbstudio/shared';
import { HttpError } from '../errors.js';
import type { Executor, JobRun } from './executor.js';
import { BatchWriter, exec, writableTarget } from './load.js';

type Endpoint = TransferSpec['source'];

const path = (e: Endpoint) => ({ database: e.database, schema: e.schema });

/** A default the target engine can take as is: a number or a plain quoted string. */
const portableDefault = (v: string | null | undefined) =>
  v !== null && v !== undefined && /^(-?\d+(\.\d+)?|'(?:[^']|'')*'|NULL)$/i.test(v.trim())
    ? v.trim()
    : undefined;

/**
 * The target table for a source table. Same-engine copies keep engine details (options, checks,
 * index methods, generated columns); cross-engine copies map types and keep only portable parts.
 * Auto-increment columns become identity columns in both cases (a serial's sequence does not
 * exist on the target).
 */
export function targetStructure(
  src: TableStructure,
  from: Engine,
  to: Engine,
  target: Endpoint,
  name: string,
  spec: TransferSpec,
  renames: Map<string, string>,
): { structure: TableStructure; warnings: string[] } {
  const same = from === to;
  const warnings: string[] = [];
  const columns: ColumnDef[] = src.columns.map((c) => {
    const t = mapColumnType(from, to, c, spec.typeMap);
    const col: ColumnDef = { name: c.name, ...t, nullable: c.nullable, comment: c.comment };
    if (c.autoIncrement || c.identity) {
      col.autoIncrement = true;
      col.identity = c.identity === 'always' && same ? 'always' : 'byDefault';
    } else if (same && c.defaultValue !== undefined) col.defaultValue = c.defaultValue;
    else {
      const d = portableDefault(c.defaultValue);
      if (d !== undefined) col.defaultValue = d;
    }
    if (same) {
      Object.assign(col, {
        unsigned: c.unsigned,
        zerofill: c.zerofill,
        charset: c.charset,
        collation: c.collation,
        onUpdate: c.onUpdate,
        enumValues: c.enumValues,
        generated: c.generated,
      });
    } else if (c.generated) {
      warnings.push(`${src.name}.${c.name}: generated column copied as a plain column`);
    }
    return col;
  });
  const keepIndex = (i: TableStructure['indexes'][number]) =>
    same || i.columns.every((c) => !c.expression);
  const portable = (i: TableStructure['indexes'][number]) =>
    same
      ? i
      : {
          ...i,
          method: undefined,
          where: undefined,
          columns: i.columns.map((c) => ({ name: c.name, order: c.order })),
        };
  const indexes = spec.options.indexes ? src.indexes.filter(keepIndex).map(portable) : [];
  if (spec.options.indexes && indexes.length < src.indexes.length)
    warnings.push(`${src.name}: expression indexes were not copied`);
  if (!same && src.checks.length) warnings.push(`${src.name}: check constraints were not copied`);
  if (src.triggers.length) warnings.push(`${src.name}: triggers are not copied`);
  const foreignKeys = spec.options.foreignKeys
    ? src.foreignKeys.map((fk) => ({
        ...fk,
        refTable: renames.get(fk.refTable) ?? fk.refTable,
        refSchema: target.schema,
      }))
    : [];
  return {
    structure: {
      database: target.database,
      schema: target.schema,
      name,
      columns,
      primaryKey: src.primaryKey ? { columns: src.primaryKey.columns } : undefined,
      indexes,
      uniques: spec.options.indexes ? src.uniques.map(portable) : [],
      foreignKeys,
      checks: same ? src.checks : [],
      triggers: [],
      comment: src.comment,
      options: same ? src.options : {},
    },
    warnings,
  };
}

/** Parents before children, so foreign keys can be added (or enforced) in order. */
export function orderByDependencies<T extends { name: string; refs: string[] }>(tables: T[]): T[] {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const out: T[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (t: T) => {
    if (state.get(t.name)) return; // done, or a cycle: keep the order we have
    state.set(t.name, 'visiting');
    for (const r of t.refs) {
      const dep = byName.get(r);
      if (dep && dep !== t) visit(dep);
    }
    state.set(t.name, 'done');
    out.push(t);
  };
  tables.forEach(visit);
  return out;
}

const ISO_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/** A source value for the target column: dates without zones, booleans, JSON as text. */
export function transferValue(v: CellValue, kind: GenericKind): WriteValue {
  if (v === null) return null;
  if (typeof v === 'object' && !Array.isArray(v) && '$binary' in v) return v as WriteValue;
  if (typeof v === 'object')
    return kind === 'json' || kind === 'text' || kind === 'varchar'
      ? JSON.stringify(v)
      : (v as WriteValue);
  switch (kind) {
    case 'bool':
      if (typeof v === 'number') return v !== 0;
      if (typeof v === 'string') {
        const s = v.toLowerCase();
        if (['1', 't', 'true', 'y', 'yes'].includes(s)) return true;
        if (['0', 'f', 'false', 'n', 'no'].includes(s)) return false;
      }
      return v;
    case 'date':
      return typeof v === 'string' && ISO_RE.test(v) ? v.slice(0, 10) : v;
    case 'datetime': {
      const m = typeof v === 'string' ? ISO_RE.exec(v) : null;
      return m ? `${m[1]} ${m[2]}` : v;
    }
    case 'timestamptz': {
      const m = typeof v === 'string' ? ISO_RE.exec(v) : null;
      return m ? `${m[1]} ${m[2]}${m[3] === 'Z' ? '+00:00' : (m[3] ?? '')}` : v;
    }
    default:
      return typeof v === 'boolean' && !/int/.test(kind) ? String(v) : v;
  }
}

interface Prepared {
  name: string;
  targetName: string;
  source: TableStructure;
  structure: TableStructure;
  refs: string[];
}

async function prepare(
  spec: TransferSpec,
  srcSession: DriverSession,
  src: DatabaseDriver,
  dst: DatabaseDriver,
): Promise<{ tables: Prepared[]; warnings: string[] }> {
  const renames = new Map(spec.tables.map((t) => [t.name, t.targetName || t.name]));
  const warnings: string[] = [];
  const tables: Prepared[] = [];
  for (const t of spec.tables) {
    const source = await src.getTableStructure(srcSession, { ...path(spec.source), name: t.name });
    const r = targetStructure(
      source,
      src.engine,
      dst.engine,
      spec.target,
      renames.get(t.name)!,
      spec,
      renames,
    );
    warnings.push(...r.warnings);
    tables.push({
      name: t.name,
      targetName: renames.get(t.name)!,
      source,
      structure: r.structure,
      refs: source.foreignKeys.map((f) => f.refTable),
    });
  }
  return { tables: orderByDependencies(tables), warnings };
}

/** Statements that create a table: without foreign keys, except on SQLite (which cannot add them later). */
function createSql(dst: DatabaseDriver, p: Prepared): string[] {
  const inline = dst.engine === 'sqlite';
  return dst.buildCreateTable({
    ...p.structure,
    foreignKeys: inline ? p.structure.foreignKeys : [],
  });
}

function foreignKeySql(dst: DatabaseDriver, p: Prepared): string[] {
  if (dst.engine === 'sqlite' || !p.structure.foreignKeys.length) return [];
  const before = { ...p.structure, foreignKeys: [] };
  return dst.buildAlterTable({ before, after: p.structure });
}

async function existingTables(dst: DatabaseDriver, s: DriverSession, e: Endpoint) {
  const list = await dst.listObjects(s, path(e), 'table');
  return new Set(list.map((o) => o.name));
}

function destructive(spec: TransferSpec, existing: Set<string>, tables: Prepared[]) {
  return tables.some(
    (t) => existing.has(t.targetName) && (spec.options.dropTarget || spec.options.emptyTarget),
  );
}

export const transferExecutor: Executor<TransferSpec> = {
  writes: () => true,
  title(spec) {
    const n = spec.tables.length;
    return `Transfer ${n === 1 ? spec.tables[0]!.name : `${n} tables`}`;
  },

  async preview(ctx, spec) {
    const target = await writableTarget(ctx, spec.target.connectionId);
    return ctx.session(spec.source.connectionId, spec.source.database, (srcS, src) =>
      ctx.session(spec.target.connectionId, spec.target.database, async (dstS, dst) => {
        const { tables, warnings } = await prepare(spec, srcS, src, dst);
        const existing = await existingTables(dst, dstS, spec.target);
        const statements: string[] = [];
        for (const t of tables) {
          const ref = { type: 'table' as const, ...path(spec.target), name: t.targetName };
          const exists = existing.has(t.targetName);
          if (exists && spec.options.dropTarget) statements.push(...dst.buildDrop(ref));
          if (spec.options.createTables && (!exists || spec.options.dropTarget))
            statements.push(...createSql(dst, t));
          else if (!exists)
            warnings.push(`${t.targetName} does not exist on the target and will be skipped`);
          if (exists && spec.options.emptyTarget && !spec.options.dropTarget)
            statements.push(dst.buildDeleteAll({ ...path(spec.target), name: t.targetName }));
        }
        for (const t of tables) statements.push(...foreignKeySql(dst, t));
        const confirm: JobPreview['confirm'] = [];
        if (target.isProduction) confirm.push('production');
        if (destructive(spec, existing, tables)) confirm.push('destructive');
        return { statements, warnings, confirm };
      }),
    );
  },

  async run(ctx, spec) {
    await writableTarget(ctx, spec.target.connectionId);
    await ctx.session(
      spec.source.connectionId,
      spec.source.database,
      (srcS, src) =>
        ctx.session(
          spec.target.connectionId,
          spec.target.database,
          async (dstS, dst) => {
            const { tables, warnings } = await prepare(spec, srcS, src, dst);
            for (const w of warnings) ctx.log('warn', w);
            const existing = await existingTables(dst, dstS, spec.target);
            ctx.progress.items = tables.map((t) => ({ name: t.name, status: 'pending', rows: 0 }));
            ctx.changed();
            const created: Prepared[] = [];
            for (const t of tables) {
              const item = ctx.progress.items.find((i) => i.name === t.name)!;
              item.status = 'running';
              ctx.changed();
              try {
                const loaded = await copyTable(
                  ctx,
                  spec,
                  t,
                  existing.has(t.targetName),
                  srcS,
                  src,
                  dstS,
                  dst,
                  item,
                );
                if (loaded) created.push(t);
                item.status = loaded || !spec.options.copyData ? 'done' : 'skipped';
              } catch (err) {
                item.status = 'failed';
                item.error = err instanceof Error ? err.message : String(err);
                if (!spec.options.continueOnError || ctx.signal.aborted) throw err;
                ctx.progress.failed++;
                ctx.log('error', `${t.name}: ${item.error}`);
              }
              ctx.changed();
            }
            for (const t of created) {
              const sql = foreignKeySql(dst, t);
              if (!sql.length) continue;
              try {
                await exec(ctx, dstS, sql);
              } catch (err) {
                if (!spec.options.continueOnError) throw err;
                ctx.progress.failed++;
                ctx.log(
                  'error',
                  `${t.targetName}: foreign keys not added`,
                  err instanceof Error ? err.message : String(err),
                );
              }
            }
            ctx.log('info', `Copied ${ctx.progress.done} rows in ${tables.length} tables`);
          },
          'target',
        ),
      'source',
    );
  },
};

async function copyTable(
  ctx: JobRun,
  spec: TransferSpec,
  t: Prepared,
  exists: boolean,
  srcS: DriverSession,
  src: DatabaseDriver,
  dstS: DriverSession,
  dst: DatabaseDriver,
  item: { rows: number; failed?: number },
): Promise<boolean> {
  const target = { ...path(spec.target), name: t.targetName };
  if (exists && spec.options.dropTarget) {
    await exec(ctx, dstS, dst.buildDrop({ type: 'table', ...target }));
    ctx.log('info', `Dropped ${t.targetName}`);
  }
  const present = exists && !spec.options.dropTarget;
  if (!present) {
    if (!spec.options.createTables) {
      ctx.log('warn', `${t.targetName} does not exist on the target; skipped`);
      return false;
    }
    await exec(ctx, dstS, createSql(dst, t));
    ctx.log('info', `Created ${t.targetName}`);
  } else if (spec.options.emptyTarget) {
    const n = await exec(ctx, dstS, [dst.buildDeleteAll(target)]);
    ctx.log('info', `Deleted ${n} rows from ${t.targetName}`);
  }
  if (!spec.options.copyData) return true;

  // The target's real columns decide what can be written (generated columns are skipped).
  const dstStructure = present ? await dst.getTableStructure(dstS, target) : t.structure;
  const dstCols = new Map(dstStructure.columns.map((c) => [c.name, c]));
  const copy = t.source.columns
    .filter((c) => !c.generated || src.engine !== dst.engine)
    .filter((c) => {
      const d = dstCols.get(c.name);
      return d && !d.generated;
    });
  if (!copy.length) return true;
  const names = copy.map((c) => c.name);
  const defs = names.map((n) => dstCols.get(n)!);
  const kinds = defs.map((d) => toGeneric(dst.engine, d).kind);
  const writer = new BatchWriter(
    ctx,
    dstS,
    { continueOnError: spec.options.continueOnError, maxErrors: 1000, transactional: true },
    async (rows) => {
      await exec(ctx, dstS, dst.buildInsertRows(target, names, rows, dstStructure.columns));
    },
    (row) => JSON.stringify(Object.fromEntries(names.map((n, i) => [n, row[i]]))),
  );
  const sql = src.buildSelect({ table: { ...path(spec.source), name: t.name }, columns: names });
  let batch: WriteValue[][] = [];
  const flush = async () => {
    const ok = await writer.write(batch);
    item.rows += ok;
    item.failed = writer.failed;
    ctx.progress.done += ok;
    ctx.changed();
    batch = [];
  };
  for await (const ev of srcS.stream(sql, [], {
    signal: ctx.signal,
    batchSize: spec.options.batchSize,
  })) {
    if (ev.kind !== 'rows') continue;
    for (const r of ev.rows) {
      batch.push(r.map((v, i) => transferValue(v as CellValue, kinds[i]!)));
      if (batch.length >= spec.options.batchSize) await flush();
    }
  }
  await flush();
  ctx.progress.failed += writer.failed;
  const identity = defs.filter((d) => d.autoIncrement || d.identity);
  if (identity.length) await exec(ctx, dstS, dst.buildAfterLoad(target, identity));
  if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
  return true;
}
