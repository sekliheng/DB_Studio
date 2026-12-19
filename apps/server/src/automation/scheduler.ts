import type { FastifyBaseLogger } from 'fastify';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import {
  isJobFinished,
  type JobSummary,
  type NotifySettings,
  type Role,
  type Schedule,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { automations, users, type AutomationRow } from '../db/schema.js';
import { toApiErrorBody } from '../errors.js';
import type { JobService } from '../jobs/service.js';
import type { NetworkPolicyService } from '../services/network.js';
import type { SmtpService } from '../services/smtp.js';
import { nextRuns } from './cron.js';
import { notifyRun, shouldNotify } from './notify.js';

export interface SchedulerDeps {
  db: AppDb;
  jobs: JobService;
  smtp: SmtpService;
  network: NetworkPolicyService;
  log: FastifyBaseLogger;
  tickMs: number;
  publicUrl?: string;
}

/**
 * Runs automations on their cron schedule inside the server (jobs need its connections and
 * secrets). Each due row is claimed with a compare-and-set on `next_run_at`, so several server
 * instances sharing one app DB start it once. A run missed while the server was down starts at
 * the next tick (once), then the schedule continues from now.
 */
export class Scheduler {
  #timer?: NodeJS.Timeout;
  #ticking = false;

  constructor(private readonly deps: SchedulerDeps) {
    deps.jobs.on('update', (_owner, job) => {
      if (job.kind === 'automation' && isJobFinished(job.status)) void this.#finished(job);
    });
  }

  start(): void {
    if (!this.deps.tickMs) return;
    this.#timer = setInterval(() => void this.tick(), this.deps.tickMs);
    this.#timer.unref();
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  /** Next run of a schedule after now (null when manual or disabled). */
  static nextRun(schedule: Schedule | null, enabled: boolean, after = new Date()): Date | null {
    return schedule && enabled ? nextRuns(schedule, after)[0]! : null;
  }

  /** Start every due automation (also called by tests). */
  async tick(now = new Date()): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const due = await this.deps.db
        .select()
        .from(automations)
        .where(
          and(
            eq(automations.enabled, true),
            isNotNull(automations.nextRunAt),
            lte(automations.nextRunAt, now),
          ),
        );
      for (const a of due) await this.#claimAndRun(a, now);
    } catch (err) {
      this.deps.log.error({ err }, 'scheduler tick failed');
    } finally {
      this.#ticking = false;
    }
  }

  async #claimAndRun(a: AutomationRow, now: Date) {
    let next: Date | null;
    try {
      next = Scheduler.nextRun(a.schedule as Schedule | null, a.enabled, now);
    } catch {
      next = null; // an expression that no longer parses stops the schedule
    }
    const claimed = await this.deps.db
      .update(automations)
      .set({ nextRunAt: next, lastRunAt: now })
      .where(and(eq(automations.id, a.id), eq(automations.nextRunAt, a.nextRunAt!)))
      .returning({ id: automations.id });
    if (!claimed.length) return; // another instance took it
    await this.run(a);
  }

  /** Start a run now (scheduler or Run now). Returns the job, or throws (and records) why not. */
  async run(a: AutomationRow): Promise<JobSummary> {
    const [owner] = await this.deps.db.select().from(users).where(eq(users.id, a.ownerId));
    try {
      if (!owner) throw new Error('The owner of this automation no longer exists');
      const job = await this.deps.jobs.start(
        { id: owner.id, role: owner.role as Role },
        { kind: 'automation', spec: { automationId: a.id }, confirm: true, title: a.name },
      );
      await this.deps.db
        .update(automations)
        .set({ lastJobId: job.id, lastStatus: job.status, lastRunAt: new Date() })
        .where(eq(automations.id, a.id));
      return job;
    } catch (err) {
      const message = toApiErrorBody(err).message;
      this.deps.log.warn({ err, automationId: a.id }, 'automation could not start');
      await this.deps.db
        .update(automations)
        .set({ lastStatus: 'failed', lastRunAt: new Date(), lastJobId: null })
        .where(eq(automations.id, a.id));
      await this.#notify(a, {
        id: '',
        status: 'failed',
        title: a.name,
        done: 0,
        failed: 0,
        error: message,
      });
      throw err;
    }
  }

  async #finished(job: JobSummary) {
    const [a] = await this.deps.db
      .select()
      .from(automations)
      .where(eq(automations.lastJobId, job.id));
    if (!a) return;
    await this.deps.db
      .update(automations)
      .set({ lastStatus: job.status })
      .where(eq(automations.id, a.id));
    await this.#notify(a, { ...job, error: job.error?.message });
  }

  async #notify(
    a: AutomationRow,
    job: Pick<
      JobSummary,
      'id' | 'status' | 'title' | 'done' | 'failed' | 'startedAt' | 'finishedAt'
    > & {
      error?: string;
    },
  ) {
    const n = a.notify as NotifySettings;
    if (!shouldNotify(n, job.status === 'succeeded')) return;
    const errors = await notifyRun(
      n,
      {
        automation: { id: a.id, name: a.name },
        job: {
          id: job.id,
          status: job.status,
          title: job.title,
          startedAt: job.startedAt,
          finishedAt: job.finishedAt,
          done: job.done,
          failed: job.failed,
          error: job.error,
        },
        url: this.deps.publicUrl,
      },
      this.deps,
    );
    await this.deps.db
      .update(automations)
      .set({ notifyError: errors.length ? errors.join('; ').slice(0, 2000) : null })
      .where(eq(automations.id, a.id));
    if (errors.length) this.deps.log.warn({ automationId: a.id, errors }, 'notification failed');
  }
}
