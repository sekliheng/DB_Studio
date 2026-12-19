import { and, eq } from 'drizzle-orm';
import type { Dialect } from '@dbstudio/sql-tools';
import {
  ERROR_CODES,
  type AutomationRunSpec,
  type AutomationStep,
  type JobKind,
  type JobPreview,
} from '@dbstudio/shared';
import { automations, jobProfiles, type AutomationRow } from '../db/schema.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { Executor, JobRun } from '../jobs/executor.js';
import { planStatements } from '../services/query-runner.js';

/** Rows kept from a SELECT in a SQL step (results are not stored; this bounds memory). */
const STEP_MAX_ROWS = 1000;

export const stepLabel = (s: AutomationStep, i: number) =>
  `${i + 1}. ${s.name?.trim() || (s.type === 'sql' ? 'SQL script' : 'Saved profile')}`;

export async function loadAutomation(
  ctx: Pick<JobRun, 'db' | 'user'>,
  id: string,
): Promise<AutomationRow> {
  const [row] = await ctx.db
    .select()
    .from(automations)
    .where(and(eq(automations.id, id), eq(automations.ownerId, ctx.user.id)));
  if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Automation not found');
  return row;
}

async function loadProfile(ctx: Pick<JobRun, 'db' | 'user'>, id: string) {
  const [row] = await ctx.db
    .select()
    .from(jobProfiles)
    .where(and(eq(jobProfiles.id, id), eq(jobProfiles.ownerId, ctx.user.id)));
  if (!row)
    throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'The saved profile of this step was deleted');
  return row;
}

/** Why a step needs confirmation (production, drop, truncate…), and read-only refusals. */
export async function stepRisks(ctx: JobRun, step: AutomationStep): Promise<string[]> {
  if (step.type === 'sql') {
    const conn = await ctx.connections.get(ctx.user.id, step.connectionId);
    const plan = planStatements(step.sql, conn.engine as Dialect, conn);
    if (conn.readOnly && plan.some((p) => p.write))
      throw new HttpError(403, ERROR_CODES.READ_ONLY, `The connection "${conn.name}" is read-only`);
    return [...new Set(plan.flatMap((p) => p.reasons))];
  }
  const profile = await loadProfile(ctx, step.profileId);
  const { EXECUTORS } = await import('../jobs/executor.js');
  const preview: JobPreview = await EXECUTORS[profile.kind as JobKind].preview(
    ctx,
    profile.spec as never,
  );
  return preview.confirm;
}

async function runSql(ctx: JobRun, step: Extract<AutomationStep, { type: 'sql' }>) {
  const conn = await ctx.connections.get(ctx.user.id, step.connectionId);
  const plan = planStatements(step.sql, conn.engine as Dialect, conn);
  if (conn.readOnly && plan.some((p) => p.write))
    throw new HttpError(403, ERROR_CODES.READ_ONLY, `The connection "${conn.name}" is read-only`);
  await ctx.session(step.connectionId, step.database, async (s) => {
    for (const p of plan) {
      if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
      const started = performance.now();
      const audit = (rowCount: number | null, error?: string) =>
        ctx.audit({
          connectionId: step.connectionId,
          database: step.database,
          sql: p.sql,
          durationMs: performance.now() - started,
          rowCount,
          error,
        });
      const r = await s
        .query(p.sql, [], { signal: ctx.signal, maxRows: STEP_MAX_ROWS })
        .catch(async (err: unknown) => {
          await audit(null, toApiErrorBody(err).message);
          throw err;
        });
      await audit(r.affectedRows ?? r.rows.length);
      ctx.progress.done += r.affectedRows ?? 0;
      ctx.log(
        'info',
        r.affectedRows != null
          ? `${r.affectedRows} row(s) affected`
          : `${r.rows.length}${r.truncated ? '+' : ''} row(s) returned`,
        p.sql.slice(0, 500),
      );
      ctx.changed();
    }
  });
}

async function runProfile(ctx: JobRun, step: Extract<AutomationStep, { type: 'profile' }>) {
  const profile = await loadProfile(ctx, step.profileId);
  if (profile.kind === 'automation')
    throw new HttpError(400, ERROR_CODES.VALIDATION, 'An automation cannot run another automation');
  const { EXECUTORS } = await import('../jobs/executor.js');
  const exec = EXECUTORS[profile.kind as JobKind];
  // The step's own progress, added to the run's when it ends.
  const child: JobRun = {
    ...ctx,
    progress: { done: 0, failed: 0, items: [] },
    log: (level, message, detail) => ctx.log(level, `${profile.name}: ${message}`, detail),
  };
  ctx.log('info', `Running profile "${profile.name}" (${profile.kind})`);
  const out = await exec.run(child, profile.spec as never);
  ctx.progress.done += child.progress.done;
  if (child.progress.failed)
    throw new HttpError(422, ERROR_CODES.DB_ERROR, `${child.progress.failed} row(s) failed`);
  return out ? out.fileId : undefined;
}

export const automationExecutor: Executor<AutomationRunSpec> = {
  title: () => 'Automation',
  // Steps may change databases: viewers cannot run automations.
  writes: () => true,

  async preview(ctx, spec) {
    const a = await loadAutomation(ctx, spec.automationId);
    const steps = a.steps as AutomationStep[];
    const warnings: string[] = [];
    const confirm = new Set<JobPreview['confirm'][number]>();
    for (const [i, s] of steps.entries()) {
      try {
        for (const r of await stepRisks(ctx, s))
          if (!a.confirmed) confirm.add(r === 'production' ? 'production' : 'destructive');
      } catch (err) {
        warnings.push(`${stepLabel(s, i)}: ${toApiErrorBody(err).message}`);
      }
    }
    return {
      statements: steps.map((s, i) =>
        s.type === 'sql' ? `-- ${stepLabel(s, i)}\n${s.sql}` : `-- ${stepLabel(s, i)}`,
      ),
      warnings,
      confirm: [...confirm],
    };
  },

  async run(ctx, spec) {
    const a = await loadAutomation(ctx, spec.automationId);
    const steps = a.steps as AutomationStep[];
    ctx.progress.items = steps.map((s, i) => ({
      name: stepLabel(s, i),
      status: 'pending',
      rows: 0,
    }));
    ctx.changed();
    let fileId: string | undefined;
    for (const [i, s] of steps.entries()) {
      const item = ctx.progress.items[i]!;
      item.status = 'running';
      ctx.changed();
      const before = ctx.progress.done;
      try {
        if (!a.confirmed && (await stepRisks(ctx, s)).length)
          throw new HttpError(
            409,
            ERROR_CODES.CONFIRMATION_REQUIRED,
            'This step changes a production database or deletes data; open the automation and confirm it',
          );
        if (s.type === 'sql') await runSql(ctx, s);
        else fileId = (await runProfile(ctx, s)) ?? fileId;
        item.rows = ctx.progress.done - before;
        item.status = 'done';
      } catch (err) {
        item.rows = ctx.progress.done - before;
        item.status = 'failed';
        item.error = toApiErrorBody(err).message;
        ctx.changed();
        if (ctx.signal.aborted || !a.continueOnError) throw err;
        ctx.progress.failed++;
        ctx.log('error', `${item.name}: ${item.error}`);
      }
      ctx.changed();
    }
    return fileId ? { fileId } : undefined;
  },
};
