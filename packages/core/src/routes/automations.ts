import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  cronPreviewSchema,
  ERROR_CODES,
  hasRole,
  saveAutomationSchema,
  type Automation,
  type AutomationCheck,
  type AutomationStep,
  type JobStatus,
  type JobSummary,
  type NotifySettings,
  type SaveAutomation,
  type Schedule,
} from '@dbstudio/shared';
import { checkSchedule, nextRuns } from '../automation/cron.js';
import { stepLabel, stepRisks } from '../automation/executor.js';
import { Scheduler } from '../automation/scheduler.js';
import { automations, jobs, type AutomationRow, type UserRow } from '../db/schema.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });

function toApi(r: AutomationRow): Automation {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? undefined,
    steps: r.steps as AutomationStep[],
    continueOnError: r.continueOnError,
    schedule: (r.schedule as Schedule | null) ?? null,
    enabled: r.enabled,
    notify: r.notify as NotifySettings,
    confirmed: r.confirmed,
    nextRunAt: r.nextRunAt?.toISOString(),
    lastRunAt: r.lastRunAt?.toISOString(),
    lastJobId: r.lastJobId ?? undefined,
    lastStatus: (r.lastStatus as JobStatus | null) ?? undefined,
    notifyError: r.notifyError ?? undefined,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Saved automations (batch jobs), their schedule and run history. */
export const automationRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  const requireWriter = (user: UserRow) => {
    if (!hasRole(user.role, 'developer'))
      throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Viewers cannot create or run automations');
  };

  async function own(userId: string, id: string): Promise<AutomationRow> {
    const [row] = await app.db
      .select()
      .from(automations)
      .where(and(eq(automations.id, id), eq(automations.ownerId, userId)));
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Automation not found');
    return row;
  }

  /** Steps that need confirmation; read-only and missing-profile problems as warnings. */
  async function check(user: UserRow, steps: AutomationStep[]): Promise<AutomationCheck> {
    const out: AutomationCheck = { confirm: [], warnings: [] };
    await app.jobs.withContext({ id: user.id, role: user.role }, async (ctx) => {
      for (const [i, s] of steps.entries()) {
        try {
          const reasons = await stepRisks(ctx, s);
          if (reasons.length) out.confirm.push({ step: i + 1, reasons });
        } catch (err) {
          out.warnings.push(`${stepLabel(s, i)}: ${toApiErrorBody(err).message}`);
        }
      }
    });
    return out;
  }

  async function values(user: UserRow, body: SaveAutomation) {
    if (body.schedule) checkSchedule(body.schedule);
    const c = await check(user, body.steps);
    if (c.confirm.length && !body.confirm)
      throw new HttpError(
        409,
        ERROR_CODES.CONFIRMATION_REQUIRED,
        'Some steps change a production database or delete data; confirm to save',
        c,
      );
    return {
      name: body.name,
      description: body.description ?? null,
      steps: body.steps,
      continueOnError: body.continueOnError,
      schedule: body.schedule,
      enabled: body.enabled,
      notify: body.notify,
      confirmed: c.confirm.length > 0,
      nextRunAt: Scheduler.nextRun(body.schedule, body.enabled),
      updatedAt: new Date(),
    };
  }

  app.get('/automations', async (req): Promise<{ automations: Automation[] }> => {
    const rows = await app.db
      .select()
      .from(automations)
      .where(eq(automations.ownerId, req.user!.id))
      .orderBy(automations.name);
    return { automations: rows.map(toApi) };
  });

  app.get('/automations/:id', { schema: { params: idParams } }, async (req) => ({
    automation: toApi(await own(req.user!.id, req.params.id)),
  }));

  app.post(
    '/automations/check',
    { schema: { body: z.object({ steps: saveAutomationSchema.shape.steps }) } },
    async (req): Promise<AutomationCheck> => check(req.user!, req.body.steps),
  );

  app.post('/automations/cron', { schema: { body: cronPreviewSchema } }, async (req) => {
    const { count, ...s } = req.body;
    checkSchedule(s);
    return { runs: nextRuns(s, new Date(), count).map((d) => d.toISOString()) };
  });

  app.post('/automations', { schema: { body: saveAutomationSchema } }, async (req, reply) => {
    const user = req.user!;
    requireWriter(user);
    const [row] = await app.db
      .insert(automations)
      .values({ ownerId: user.id, ...(await values(user, req.body)) })
      .returning();
    reply.code(201);
    return { automation: toApi(row!) };
  });

  app.put(
    '/automations/:id',
    { schema: { params: idParams, body: saveAutomationSchema } },
    async (req) => {
      const user = req.user!;
      requireWriter(user);
      await own(user.id, req.params.id);
      const [row] = await app.db
        .update(automations)
        .set(await values(user, req.body))
        .where(eq(automations.id, req.params.id))
        .returning();
      return { automation: toApi(row!) };
    },
  );

  app.delete('/automations/:id', { schema: { params: idParams } }, async (req, reply) => {
    await own(req.user!.id, req.params.id);
    await app.db.delete(automations).where(eq(automations.id, req.params.id));
    reply.code(204);
  });

  app.post(
    '/automations/:id/run',
    { schema: { params: idParams } },
    async (req, reply): Promise<{ job: JobSummary }> => {
      const user = req.user!;
      requireWriter(user);
      const job = await app.scheduler.run(await own(user.id, req.params.id));
      reply.code(202);
      return { job };
    },
  );

  app.get(
    '/automations/:id/runs',
    { schema: { params: idParams } },
    async (req): Promise<{ jobs: JobSummary[] }> => {
      const a = await own(req.user!.id, req.params.id);
      return {
        jobs: await app.jobs.list(
          req.user!.id,
          50,
          and(eq(jobs.kind, 'automation'), sql`${jobs.spec}->>'automationId' = ${a.id}`),
        ),
      };
    },
  );
};
