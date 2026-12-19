import { and, eq } from 'drizzle-orm';
import {
  ERROR_CODES,
  type JobPreview,
  type ModelDocument,
  type ModelSyncSpec,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { models } from '../db/schema.js';
import { HttpError } from '../errors.js';
import type { Executor, JobRun } from '../jobs/executor.js';
import { writableTarget } from '../jobs/load.js';
import { ProjectService } from '../services/projects.js';
import { pathOf } from '../sync/objects.js';
import { runPlan } from '../sync/structure.js';
import { modelSyncPlan } from './model-sql.js';

/** A model the user may see: their own, or in one of their projects. */
export async function loadModel(db: AppDb, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(models)
    .where(and(eq(models.id, id), new ProjectService(db).canSee(models, userId)));
  if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Model not found');
  return { ...row, document: row.document as ModelDocument };
}

async function planned<T>(
  ctx: JobRun,
  spec: ModelSyncSpec,
  fn: (
    plan: Awaited<ReturnType<typeof modelSyncPlan>>,
    session: Parameters<Parameters<JobRun['session']>[2]>[0],
  ) => Promise<T>,
): Promise<T> {
  const model = await loadModel(ctx.db, ctx.user.id, spec.modelId);
  return ctx.session(
    spec.target.connectionId,
    spec.target.database,
    async (s, d) =>
      fn(await modelSyncPlan(model.document, spec.items, d, s, pathOf(spec.target)), s),
    'target',
  );
}

/** Applies a data model to a database: the model is the source of a structure sync. */
export const modelSyncExecutor: Executor<ModelSyncSpec> = {
  title: (spec) => `Model sync (${spec.items.length} table${spec.items.length === 1 ? '' : 's'})`,
  writes: () => true,

  async preview(ctx, spec) {
    const target = await writableTarget(ctx, spec.target.connectionId);
    const p = await planned(ctx, spec, async (plan) => plan);
    const confirm: JobPreview['confirm'] = [];
    if (target.isProduction) confirm.push('production');
    if (p.destructive) confirm.push('destructive');
    if (!p.steps.length) p.warnings.push('The selected tables already match the model');
    return { statements: p.steps.flatMap((s) => s.statements), warnings: p.warnings, confirm };
  },

  async run(ctx, spec) {
    await writableTarget(ctx, spec.target.connectionId);
    await planned(ctx, spec, (plan, s) => runPlan(ctx, s, plan, spec.continueOnError));
  },
};
