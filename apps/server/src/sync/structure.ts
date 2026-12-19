import {
  diffTables,
  isDestructiveDelta,
  type DatabaseDriver,
  type DriverSession,
} from '@dbstudio/drivers';
import type {
  JobPreview,
  ObjectDefinition,
  ObjectPath,
  StructureCompareInput,
  StructureCompareResult,
  StructureSyncSpec,
  SyncObjectType,
  TableStructure,
} from '@dbstudio/shared';
import { compareSchemas, normalizeObject, SYNC_TYPE_ORDER } from '@dbstudio/sql-tools';
import type { Executor, JobRun } from '../jobs/executor.js';
import { exec, writableTarget } from '../jobs/load.js';
import {
  createDefinition,
  definitionAt,
  listSyncObjects,
  orderTables,
  pathOf,
  readObject,
  requireSameFamily,
  sequenceOwner,
  syncTypes,
  tableAt,
  type ListedObject,
  withoutOwner,
  type ObjectBody,
} from './objects.js';

type SessionFn = JobRun['session'];
export type Loaded = Awaited<ReturnType<typeof readObject>>;

export async function compareStructures(
  session: SessionFn,
  input: StructureCompareInput,
): Promise<StructureCompareResult> {
  const { source, target } = input;
  return session(
    source.connectionId,
    source.database,
    (srcS, src) =>
      session(
        target.connectionId,
        target.database,
        async (dstS, dst) => {
          requireSameFamily(src, dst);
          const types = syncTypes([src, dst], input.types);
          const read = async (d: DatabaseDriver, s: DriverSession, e: typeof source) => {
            const out: Loaded[] = [];
            for (const o of await listSyncObjects(d, s, pathOf(e), types))
              out.push(await readObject(d, s, o, { ddl: 'fallback' }));
            return out;
          };
          const a = await read(src, srcS, source);
          const b = await read(dst, dstS, target);
          const items = compareSchemas(
            { ...pathOf(source), objects: a },
            { ...pathOf(target), objects: b },
          );
          const warnings = [...a, ...b]
            .filter((o) => o.body === undefined)
            .map((o) => `${o.name}: compared by its DDL text (its definition could not be read)`);
          return { items, warnings: [...new Set(warnings)] };
        },
        'target',
      ),
    'source',
  );
}

export interface Step {
  /** Progress label: the object the statements are for. */
  label: string;
  statements: string[];
}

export interface Plan {
  steps: Step[];
  warnings: string[];
  destructive: boolean;
}

export const key = (type: string, name: string) => `${type}\u0000${name}`;

/** Deployment script for the selected differences, in an order the target can apply. */
async function plan(
  spec: StructureSyncSpec,
  srcS: DriverSession,
  src: DatabaseDriver,
  dstS: DriverSession,
  dst: DatabaseDriver,
): Promise<Plan> {
  requireSameFamily(src, dst);
  const from = pathOf(spec.source);
  const to = pathOf(spec.target);
  const wanted = new Set(spec.items.map((i) => key(i.type, i.name)));
  const types = syncTypes([src, dst], [...new Set(spec.items.map((i) => i.type))]);
  const pick = (list: ListedObject[]) => list.filter((o) => wanted.has(key(o.type, o.name)));
  const srcList = pick(await listSyncObjects(src, srcS, from, types));
  const dstList = pick(await listSyncObjects(dst, dstS, to, types));
  const srcObjs = new Map<string, Loaded>();
  const dstObjs = new Map<string, Loaded>();
  for (const o of srcList) srcObjs.set(key(o.type, o.name), await readObject(src, srcS, o));
  for (const o of dstList) dstObjs.set(key(o.type, o.name), await readObject(dst, dstS, o));
  return buildPlan({ items: spec.items, srcObjs, dstObjs, from, to, dst });
}

export interface PlanInput {
  items: StructureSyncSpec['items'];
  /** Source objects by `key(type, name)`, already at `from`. */
  srcObjs: Map<string, Loaded>;
  dstObjs: Map<string, Loaded>;
  from: ObjectPath;
  to: ObjectPath;
  dst: DatabaseDriver;
}

/**
 * The deployment steps that make the target's selected objects match the source's. The source
 * is a live schema (structure sync) or a data model's tables (model sync).
 */
export function buildPlan({ items, srcObjs, dstObjs, from, to, dst }: PlanInput): Plan {
  const spec = { items };
  const warnings: string[] = [];
  let destructive = false;
  const steps: Step[] = [];
  const add = (label: string, statements: string[]) => {
    if (statements.length) steps.push({ label, statements });
  };
  const sorted = [...spec.items].sort((a, b) => SYNC_TYPE_ORDER[a.type] - SYNC_TYPE_ORDER[b.type]);

  for (const item of spec.items) {
    const k = key(item.type, item.name);
    if (!srcObjs.has(k) && !dstObjs.has(k))
      warnings.push(`${item.name}: not found in either schema; skipped`);
  }

  // 1. Sequences, before the tables that may use them.
  // 2. New tables (foreign keys come after every table exists), then changed tables.
  const created: { name: string; body: TableStructure }[] = [];
  const inlineFks = dst.engine === 'sqlite';
  for (const item of sorted) {
    const k = key(item.type, item.name);
    const s = srcObjs.get(k);
    const d = dstObjs.get(k);
    if (!s) continue;
    if (s.body === undefined) {
      warnings.push(`${item.name}: its definition could not be read; skipped`);
      continue;
    }
    if (d && sameBody(item.type, s.body, d.body, from, to)) continue; // identical
    if (item.type === 'table') {
      const after = tableAt(s.body as TableStructure, from, to);
      if (!d) created.push({ name: item.name, body: after });
      else if (d.body === undefined)
        warnings.push(`${item.name}: the target table could not be read; skipped`);
      else {
        const before = { ...(d.body as TableStructure), triggers: [] };
        if (isDestructiveDelta(diffTables({ before, after }))) destructive = true;
        add(`Alter table ${item.name}`, dst.buildAlterTable({ before, after }));
      }
    }
  }
  const createdOrdered = orderTables(created);
  const preTables: Step[] = [];
  const owners: Step[] = [];
  for (const item of sorted.filter((i) => i.type === 'sequence')) {
    const s = srcObjs.get(key(item.type, item.name));
    const d = dstObjs.get(key(item.type, item.name));
    if (!s?.body || (d && sameBody(item.type, s.body, d.body, from, to))) continue;
    const def = definitionAt(s.body as ObjectDefinition, from, to);
    const before = d?.body as ObjectDefinition | undefined;
    // A new sequence owned by a column is tied to it once its table exists.
    const stmts = createDefinition(dst, before ? def : withoutOwner(def), d?.ref, before);
    if (stmts.length) preTables.push({ label: `Sequence ${item.name}`, statements: stmts });
    if (!before)
      owners.push({ label: `Owner of sequence ${item.name}`, statements: sequenceOwner(dst, def) });
  }
  const tableSteps: Step[] = createdOrdered.map((t) => ({
    label: `Create table ${t.name}`,
    statements: dst.buildCreateTable(inlineFks ? t.body : { ...t.body, foreignKeys: [] }),
  }));
  const alterSteps = steps.splice(0);
  steps.push(
    ...preTables,
    ...tableSteps,
    ...alterSteps,
    ...owners.filter((o) => o.statements.length),
  );
  if (!inlineFks)
    for (const t of createdOrdered)
      if (t.body.foreignKeys.length)
        add(
          `Foreign keys of ${t.name}`,
          dst.buildAlterTable({ before: { ...t.body, foreignKeys: [] }, after: t.body }),
        );

  // 3. Views, routines, triggers and events: created, or replaced when they differ.
  for (const item of sorted) {
    if (item.type === 'table' || item.type === 'sequence') continue;
    const s = srcObjs.get(key(item.type, item.name));
    const d = dstObjs.get(key(item.type, item.name));
    if (!s?.body || (d && sameBody(item.type, s.body, d.body, from, to))) continue;
    const def = definitionAt(s.body as ObjectDefinition, from, to);
    add(
      `${d ? 'Replace' : 'Create'} ${label(item.type)} ${item.name}`,
      createDefinition(dst, def, d?.ref),
    );
  }

  // 4. Objects only on the target: dropped, dependents first.
  const drops = [...spec.items]
    .filter((i) => !srcObjs.has(key(i.type, i.name)) && dstObjs.has(key(i.type, i.name)))
    .sort((a, b) => SYNC_TYPE_ORDER[b.type] - SYNC_TYPE_ORDER[a.type]);
  const dropTables = orderTables(
    drops
      .filter((i) => i.type === 'table')
      .map((i) => ({
        name: i.name,
        body: dstObjs.get(key(i.type, i.name))!.body as TableStructure,
      }))
      .filter((t) => t.body),
  ).reverse();
  for (const item of drops) {
    if (item.type === 'table') continue;
    destructive = true;
    add(
      `Drop ${label(item.type)} ${item.name}`,
      dst.buildDrop(dstObjs.get(key(item.type, item.name))!.ref),
    );
  }
  const seqDrops = steps.filter((s) => s.label.startsWith('Drop sequence'));
  steps.splice(steps.length - seqDrops.length, seqDrops.length);
  for (const t of dropTables) {
    destructive = true;
    add(`Drop table ${t.name}`, dst.buildDrop(dstObjs.get(key('table', t.name))!.ref));
  }
  steps.push(...seqDrops);
  return { steps, warnings, destructive };
}

const label = (t: SyncObjectType) =>
  ({
    table: 'table',
    view: 'view',
    materializedView: 'materialized view',
    function: 'function',
    procedure: 'procedure',
    trigger: 'trigger',
    event: 'event',
    sequence: 'sequence',
  })[t];

function sameBody(
  type: SyncObjectType,
  a: ObjectBody,
  b: ObjectBody | undefined,
  from: ObjectPath,
  to: ObjectPath,
): boolean {
  if (b === undefined) return false;
  return (
    JSON.stringify(normalizeObject(type, a, from)) === JSON.stringify(normalizeObject(type, b, to))
  );
}

function withSessions<T>(
  ctx: JobRun,
  spec: StructureSyncSpec,
  fn: (
    srcS: DriverSession,
    src: DatabaseDriver,
    dstS: DriverSession,
    dst: DatabaseDriver,
  ) => Promise<T>,
): Promise<T> {
  return ctx.session(
    spec.source.connectionId,
    spec.source.database,
    (srcS, src) =>
      ctx.session(
        spec.target.connectionId,
        spec.target.database,
        (dstS, dst) => fn(srcS, src, dstS, dst),
        'target',
      ),
    'source',
  );
}

export const structureSyncExecutor: Executor<StructureSyncSpec> = {
  title: (spec) =>
    `Structure sync (${spec.items.length} object${spec.items.length === 1 ? '' : 's'})`,
  writes: () => true,

  async preview(ctx, spec) {
    const target = await writableTarget(ctx, spec.target.connectionId);
    const p = await withSessions(ctx, spec, (a, b, c, d) => plan(spec, a, b, c, d));
    const confirm: JobPreview['confirm'] = [];
    if (target.isProduction) confirm.push('production');
    if (p.destructive) confirm.push('destructive');
    if (!p.steps.length) p.warnings.push('The selected objects are already identical');
    return { statements: p.steps.flatMap((s) => s.statements), warnings: p.warnings, confirm };
  },

  async run(ctx, spec) {
    await writableTarget(ctx, spec.target.connectionId);
    await withSessions(ctx, spec, async (srcS, src, dstS, dst) => {
      await runPlan(ctx, dstS, await plan(spec, srcS, src, dstS, dst), spec.continueOnError);
    });
  },
};

/** Runs a plan's steps on the target with per-step progress. */
export async function runPlan(
  ctx: JobRun,
  dstS: DriverSession,
  p: Plan,
  continueOnError: boolean,
): Promise<void> {
  for (const w of p.warnings) ctx.log('warn', w);
  ctx.progress.items = p.steps.map((s) => ({ name: s.label, status: 'pending', rows: 0 }));
  ctx.progress.total = p.steps.length;
  ctx.changed();
  for (const [i, step] of p.steps.entries()) {
    const item = ctx.progress.items[i]!;
    item.status = 'running';
    ctx.changed();
    try {
      await exec(ctx, dstS, step.statements);
      item.status = 'done';
      ctx.log('info', step.label);
    } catch (err) {
      item.status = 'failed';
      item.error = err instanceof Error ? err.message : String(err);
      if (!continueOnError || ctx.signal.aborted) throw err;
      ctx.progress.failed++;
      ctx.log('error', `${step.label}: ${item.error}`, step.statements.join(';\n'));
    }
    ctx.progress.done = i + 1;
    ctx.changed();
  }
  ctx.log('info', `Applied ${p.steps.length} change(s)`);
}
