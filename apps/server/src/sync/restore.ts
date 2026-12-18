import type { DatabaseDriver, DriverSession } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type BackupObject,
  type JobPreview,
  type ObjectRef,
  type RestoreSpec,
} from '@dbstudio/shared';
import { splitStatements, type Dialect } from '@dbstudio/sql-tools';
import { and, eq } from 'drizzle-orm';
import { backups, type BackupRow } from '../db/schema.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { Executor, JobRun } from '../jobs/executor.js';
import { writableTarget } from '../jobs/load.js';
import { readSections, type SectionMark } from './backup-format.js';
import { pathOf, sameFamily } from './objects.js';

/** Restores a backup's script into a database/schema, optionally only some of its objects. */

export async function backupRow(ctx: JobRun, id: string): Promise<BackupRow> {
  const [row] = await ctx.db
    .select()
    .from(backups)
    .where(and(eq(backups.id, id), eq(backups.ownerId, ctx.user.id)));
  if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Backup not found');
  return row;
}

const key = (o: { type: string; name: string }) => `${o.type}\u0000${o.name}`;

function chosen(row: BackupRow, spec: RestoreSpec): BackupObject[] {
  const all = row.objects as BackupObject[];
  if (!spec.objects) return all;
  const wanted = new Set(spec.objects.map(key));
  return all.filter((o) => wanted.has(key(o)));
}

/** DROP … IF EXISTS for the chosen objects, dependents (and child tables) first. */
function dropStatements(driver: DatabaseDriver, objects: BackupObject[], spec: RestoreSpec) {
  return [...objects].reverse().flatMap((o) => {
    const ref: ObjectRef = {
      type: o.type,
      name: o.objectName ?? o.name,
      parent: o.parent,
      signature: o.signature,
      ...pathOf(spec.target),
    };
    return driver.buildDrop(ref, { ifExists: true });
  });
}

function checkEngine(row: BackupRow, driver: DatabaseDriver) {
  if (!sameFamily(row.engine as never, driver.engine))
    throw new HttpError(
      422,
      ERROR_CODES.VALIDATION,
      `This ${row.engine} backup cannot be restored to a ${driver.engine} connection`,
    );
}

async function withTarget<T>(
  ctx: JobRun,
  spec: RestoreSpec,
  fn: (s: DriverSession, d: DatabaseDriver) => Promise<T>,
  opts: { context: boolean },
): Promise<T> {
  return ctx.session(spec.target.connectionId, spec.target.database, async (s, d) => {
    // Backups hold unqualified statements: they run in the target database/schema. (The
    // preview runs nothing, and must not move the shared browsing session.)
    if (opts.context && (spec.target.database || spec.target.schema))
      await s.setContext(pathOf(spec.target));
    return fn(s, d);
  });
}

/** Runs the selected sections of the script, `onStatement` per statement. */
async function replay(
  ctx: JobRun,
  row: BackupRow,
  spec: RestoreSpec,
  objects: BackupObject[],
  onStatement: (sql: string, mark: SectionMark) => Promise<void>,
) {
  const wanted = new Set(objects.map(key));
  const dialect = row.engine as Dialect;
  let pending = '';
  await readSections(
    ctx.files.pathOf(row.fileId),
    async (mark, text, final) => {
      if (!wanted.has(key(mark)) || (mark.part === 'data' && !spec.includeData)) return;
      pending += text;
      // Data parts are run in pieces; other parts (stored code) only whole.
      if (!final && mark.part !== 'data') return;
      const stmts = splitStatements(pending, dialect);
      const ready = final ? stmts : stmts.slice(0, -1);
      pending = final || !stmts.length ? '' : pending.slice(stmts[stmts.length - 1]!.start);
      for (const s of ready) await onStatement(s.sql, mark);
    },
    { signal: ctx.signal },
  );
}

/** Stops the preview once it has enough statements. */
class Enough extends Error {}

export const restoreExecutor: Executor<RestoreSpec> = {
  title: () => 'Restore backup',
  writes: () => true,

  async preview(ctx, spec) {
    const row = await backupRow(ctx, spec.backupId);
    const target = await writableTarget(ctx, spec.target.connectionId);
    const objects = chosen(row, spec);
    const warnings: string[] = [];
    const statements = await withTarget(
      ctx,
      spec,
      async (_s, driver) => {
        checkEngine(row, driver);
        const out = spec.dropExisting ? dropStatements(driver, objects, spec) : [];
        try {
          await replay(ctx, row, spec, objects, async (sql) => {
            out.push(sql);
            if (out.length >= 60) throw new Enough();
          });
        } catch (err) {
          if (!(err instanceof Enough)) throw err;
          warnings.push('Only the first statements are shown');
        }
        return out;
      },
      { context: false },
    );
    if (!objects.length) warnings.push('No objects selected');
    const confirm: JobPreview['confirm'] = [];
    if (target.isProduction) confirm.push('production');
    if (spec.dropExisting) confirm.push('destructive');
    return { statements, warnings, confirm };
  },

  async run(ctx, spec) {
    const row = await backupRow(ctx, spec.backupId);
    await writableTarget(ctx, spec.target.connectionId);
    const objects = chosen(row, spec);
    await withTarget(
      ctx,
      spec,
      async (session, driver) => {
        checkEngine(row, driver);
        ctx.progress.items = objects.map((o) => ({ name: o.name, status: 'pending', rows: 0 }));
        ctx.changed();
        const run = async (sql: string, item?: (typeof ctx.progress.items)[number]) => {
          if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
          try {
            await session.query(sql, [], { signal: ctx.signal });
            ctx.progress.done++;
          } catch (err) {
            if (!spec.continueOnError || ctx.signal.aborted) throw err;
            ctx.progress.failed++;
            if (item) item.failed = (item.failed ?? 0) + 1;
            const e = toApiErrorBody(err);
            ctx.log('error', e.dbError?.message ?? e.message, sql);
          }
          ctx.changed();
        };
        if (spec.dropExisting)
          for (const sql of dropStatements(driver, objects, spec)) await run(sql);
        await replay(ctx, row, spec, objects, async (sql, mark) => {
          const item = ctx.progress.items.find((i) => i.name === mark.name);
          if (item?.status === 'pending') {
            for (const i of ctx.progress.items) if (i.status === 'running') i.status = 'done';
            item.status = 'running';
          }
          await run(sql, item);
        });
        for (const i of ctx.progress.items) if (i.status !== 'failed') i.status = 'done';
        ctx.log('info', `Restored ${objects.length} objects (${ctx.progress.done} statements)`);
      },
      { context: true },
    );
  },
};
