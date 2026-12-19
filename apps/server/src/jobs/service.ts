import { EventEmitter } from 'node:events';
import type { FastifyBaseLogger } from 'fastify';
import { and, desc, eq, inArray, type SQL } from 'drizzle-orm';
import {
  ERROR_CODES,
  hasRole,
  isJobFinished,
  type ApiError,
  type JobDetail,
  type JobItem,
  type JobKind,
  type JobLogEntry,
  type JobPreview,
  type JobResult,
  type JobSpec,
  type JobStatus,
  type JobSummary,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { files, jobs, type JobRow } from '../db/schema.js';
import { recordHistory } from '../services/changes.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { ConnectionService } from '../services/connections.js';
import { toStoredFile, type FileStore } from '../services/files.js';
import type { SessionPool } from '../services/pool.js';
import { EXECUTORS, type JobRun, type JobUser } from './executor.js';

const LOG_LIMIT = 500;
const EMIT_MS = 250;
const SAVE_MS = 2000;

interface Progress {
  done: number;
  total?: number;
  failed: number;
  items: JobItem[];
}

interface Active {
  row: JobRow;
  user: JobUser;
  progress: Progress;
  log: JobLogEntry[];
  /** Connections the job opened (for the audit log). */
  connections: Set<string>;
  abort: AbortController;
  emitTimer?: NodeJS.Timeout;
  savedAt: number;
}

export interface JobServiceDeps {
  db: AppDb;
  pool: SessionPool;
  connections: ConnectionService;
  files: FileStore;
  log: FastifyBaseLogger;
  concurrency: number;
}

/**
 * Runs export, import, transfer, sync, backup and restore jobs inside the server process: a FIFO queue with bounded
 * concurrency, progress as `update` events (forwarded over the WebSocket), and the job's state,
 * capped log and output file kept in the app DB. Jobs left running by a restart are marked
 * `interrupted`.
 */
export class JobService extends EventEmitter<{ update: [ownerId: string, job: JobSummary] }> {
  readonly #active = new Map<string, Active>();
  readonly #queue: string[] = [];
  #running = 0;
  #closed = false;

  constructor(private readonly deps: JobServiceDeps) {
    super();
  }

  async init(): Promise<void> {
    await this.deps.db
      .update(jobs)
      .set({
        status: 'interrupted',
        finishedAt: new Date(),
        error: {
          code: ERROR_CODES.CANCELLED,
          message: 'The server stopped while the job was running',
        },
      })
      .where(inArray(jobs.status, ['queued', 'running']));
  }

  /** Run `fn` with a preview context for `user` (checks that read connections and profiles). */
  withContext<T>(user: JobUser, fn: (ctx: JobRun) => Promise<T>): Promise<T> {
    return fn(this.#context(user));
  }

  /** What the job would do, and whether it needs confirmation. */
  async preview(user: JobUser, job: JobSpec): Promise<JobPreview> {
    const exec = EXECUTORS[job.kind];
    if (exec.writes(job.spec as never) && !hasRole(user.role, 'developer'))
      throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Viewers can read data but not change it');
    // Previews use the connection's shared browsing session (no job session to close).
    return exec.preview(this.#context(user), job.spec as never);
  }

  async start(
    user: JobUser,
    job: JobSpec & { confirm?: boolean; title?: string },
    profileId?: string,
  ): Promise<JobSummary> {
    const preview = await this.preview(user, job);
    if (preview.confirm.length && !job.confirm)
      throw new HttpError(
        409,
        ERROR_CODES.CONFIRMATION_REQUIRED,
        'This job changes a production database or deletes data; confirm to run it',
        { reasons: preview.confirm },
      );
    const exec = EXECUTORS[job.kind];
    const [row] = await this.deps.db
      .insert(jobs)
      .values({
        ownerId: user.id,
        kind: job.kind,
        title: (job.title?.trim() || exec.title(job.spec as never)).slice(0, 200),
        spec: job.spec,
        status: 'queued',
        progress: { done: 0, failed: 0, items: [] },
        profileId,
      })
      .returning();
    const active: Active = {
      row: row!,
      user,
      progress: { done: 0, failed: 0, items: [] },
      log: [],
      connections: new Set(),
      abort: new AbortController(),
      savedAt: 0,
    };
    this.#active.set(row!.id, active);
    this.#queue.push(row!.id);
    this.#emit(active);
    this.#pump();
    return this.#summary(active.row, active);
  }

  async list(ownerId: string, limit = 50, where?: SQL): Promise<JobSummary[]> {
    const rows = await this.deps.db
      .select()
      .from(jobs)
      .where(where ? and(eq(jobs.ownerId, ownerId), where) : eq(jobs.ownerId, ownerId))
      .orderBy(desc(jobs.createdAt))
      .limit(limit);
    return Promise.all(rows.map((r) => this.#summary(r, this.#active.get(r.id))));
  }

  async get(ownerId: string, id: string): Promise<JobDetail> {
    const row = await this.#row(ownerId, id);
    const active = this.#active.get(id);
    return {
      ...(await this.#summary(row, active)),
      spec: { kind: row.kind, spec: row.spec } as JobSpec,
      log: active ? [...active.log] : ((row.log as JobLogEntry[]) ?? []),
    };
  }

  async cancel(ownerId: string, id: string): Promise<void> {
    await this.#row(ownerId, id);
    const active = this.#active.get(id);
    if (!active) return;
    const queued = this.#queue.indexOf(id);
    if (queued >= 0) {
      this.#queue.splice(queued, 1);
      await this.#finish(active, 'cancelled');
      return;
    }
    active.abort.abort();
  }

  async delete(ownerId: string, id: string): Promise<void> {
    const row = await this.#row(ownerId, id);
    if (!isJobFinished(row.status as JobStatus))
      throw new HttpError(409, ERROR_CODES.CONFLICT, 'Cancel the job before deleting it');
    await this.deps.db.delete(jobs).where(eq(jobs.id, id));
    if (row.fileId) await this.deps.files.delete(ownerId, row.fileId).catch(() => undefined);
  }

  /** Cancel everything and wait for running jobs to stop (server shutdown). */
  async close(): Promise<void> {
    this.#closed = true;
    this.#queue.length = 0;
    for (const a of this.#active.values()) a.abort.abort();
    const deadline = Date.now() + 10_000;
    while (this.#running > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  }

  /* ---------------------------------------- internals ---------------------------------------- */

  async #row(ownerId: string, id: string): Promise<JobRow> {
    const [row] = await this.deps.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, id), eq(jobs.ownerId, ownerId)));
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Job not found');
    return row;
  }

  async #summary(row: JobRow, active?: Active): Promise<JobSummary> {
    const p = active?.progress ?? (row.progress as Progress);
    let file: JobSummary['file'];
    if (row.fileId) {
      const [f] = await this.deps.db.select().from(files).where(eq(files.id, row.fileId));
      if (f && f.expiresAt.getTime() > Date.now()) file = toStoredFile(f);
    }
    return {
      id: row.id,
      kind: row.kind as JobKind,
      title: row.title,
      status: row.status as JobStatus,
      done: p.done,
      total: p.total,
      failed: p.failed,
      items: p.items,
      createdAt: row.createdAt.toISOString(),
      startedAt: row.startedAt?.toISOString(),
      finishedAt: row.finishedAt?.toISOString(),
      error: (row.error as ApiError['error'] | null) ?? undefined,
      file,
      profileId: row.profileId ?? undefined,
      result: (row.result as JobResult | null) ?? undefined,
    };
  }

  #emit(a: Active, now = false) {
    if (a.emitTimer && !now) return;
    const send = () => {
      a.emitTimer = undefined;
      void this.#summary(a.row, a).then((s) => this.emit('update', a.row.ownerId, s));
      if (Date.now() - a.savedAt > SAVE_MS && !isJobFinished(a.row.status as JobStatus)) {
        a.savedAt = Date.now();
        void this.deps.db
          .update(jobs)
          .set({ progress: a.progress, log: a.log })
          .where(eq(jobs.id, a.row.id))
          .catch(() => undefined);
      }
    };
    if (now) {
      clearTimeout(a.emitTimer);
      send();
    } else a.emitTimer = setTimeout(send, EMIT_MS);
  }

  #pump() {
    while (!this.#closed && this.#running < this.deps.concurrency && this.#queue.length) {
      const id = this.#queue.shift()!;
      const a = this.#active.get(id);
      if (!a) continue;
      this.#running++;
      void this.#execute(a).finally(() => {
        this.#running--;
        this.#pump();
      });
    }
  }

  #context(user: JobUser, a?: Active): JobRun {
    const deps = this.deps;
    const id = a?.row.id ?? 'preview';
    const keys = new Set<string>();
    const add = (level: JobLogEntry['level'], message: string, detail?: string) => {
      if (!a) return;
      a.log.push({ at: new Date().toISOString(), level, message, detail: detail?.slice(0, 4000) });
      if (a.log.length > LOG_LIMIT) a.log.splice(1, a.log.length - LOG_LIMIT);
      this.#emit(a);
    };
    return {
      id,
      user,
      signal: a?.abort.signal ?? new AbortController().signal,
      files: deps.files,
      connections: deps.connections,
      db: deps.db,
      log: add,
      audit: (entry) => recordHistory(deps, { ...entry, userId: user.id, auditOnly: true }),
      progress: a?.progress ?? { done: 0, failed: 0, items: [] },
      changed: () => a && this.#emit(a),
      session: (connectionId, database, fn, role = 'main') => {
        if (!a) return deps.pool.run(user.id, connectionId, { database }, fn);
        a.connections.add(connectionId);
        const sessionKey = `job:${id}:${role}`;
        keys.add(`${connectionId}|${sessionKey}`);
        return deps.pool.run(user.id, connectionId, { sessionKey, database }, fn);
      },
      closeSessions: async () => {
        for (const k of keys) {
          const [connectionId, sessionKey] = k.split('|') as [string, string];
          await deps.pool.closeSession(user.id, connectionId, sessionKey).catch(() => undefined);
        }
        keys.clear();
      },
    };
  }

  async #execute(a: Active) {
    const exec = EXECUTORS[a.row.kind as JobKind];
    const ctx = this.#context(a.user, a);
    a.row.status = 'running';
    a.row.startedAt = new Date();
    await this.deps.db
      .update(jobs)
      .set({ status: 'running', startedAt: a.row.startedAt })
      .where(eq(jobs.id, a.row.id));
    this.#emit(a, true);
    try {
      const result = await exec.run(ctx, a.row.spec as never);
      if (a.abort.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
      a.row.fileId = result?.fileId ?? null;
      a.row.result = result?.result ?? null;
      const status: JobStatus = a.progress.failed > 0 ? 'failed' : 'succeeded';
      if (status === 'failed')
        a.row.error = {
          code: ERROR_CODES.DB_ERROR,
          message: `${a.progress.failed} row(s) failed; see the log`,
        };
      await this.#finish(a, status);
    } catch (err) {
      const cancelled = a.abort.signal.aborted;
      if (!cancelled) this.deps.log.warn({ err, jobId: a.row.id }, 'job failed');
      const error: ApiError['error'] = cancelled
        ? { code: ERROR_CODES.CANCELLED, message: 'Cancelled' }
        : toApiErrorBody(err);
      a.row.error = error;
      if (!cancelled) ctx.log('error', error.message, error.dbError?.statement);
      await this.#finish(a, cancelled ? 'cancelled' : 'failed');
    } finally {
      await ctx.closeSessions();
    }
  }

  async #finish(a: Active, status: JobStatus) {
    a.row.status = status;
    a.row.finishedAt = new Date();
    for (const item of a.progress.items)
      if (item.status === 'running' || item.status === 'pending')
        item.status = status === 'succeeded' ? 'done' : 'skipped';
    await this.deps.db
      .update(jobs)
      .set({
        status,
        finishedAt: a.row.finishedAt,
        progress: a.progress,
        log: a.log,
        error: a.row.error ?? null,
        fileId: a.row.fileId ?? null,
        result: a.row.result ?? null,
      })
      .where(eq(jobs.id, a.row.id));
    for (const connectionId of a.connections)
      await recordHistory(this.deps, {
        userId: a.user.id,
        connectionId,
        sql: `-- Job "${a.row.title}" (${a.row.kind}), ${a.progress.done} row(s)`,
        status: status === 'cancelled' ? 'cancelled' : status === 'succeeded' ? 'ok' : 'error',
        durationMs: a.row.finishedAt.getTime() - (a.row.startedAt ?? a.row.finishedAt).getTime(),
        rowCount: a.progress.done,
        error: (a.row.error as ApiError['error'] | null)?.message,
        auditOnly: true,
      });
    this.#emit(a, true);
    this.#active.delete(a.row.id);
  }
}
