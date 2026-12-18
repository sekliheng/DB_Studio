import type { DriverSession } from '@dbstudio/drivers';
import { ERROR_CODES, type WriteValue } from '@dbstudio/shared';
import type { ConnectionRow } from '../db/schema.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { JobRun } from './executor.js';

/** A connection a job writes to: refused when read-only. */
export async function writableTarget(ctx: JobRun, connectionId: string): Promise<ConnectionRow> {
  const conn = await ctx.connections.get(ctx.user.id, connectionId);
  if (conn.readOnly)
    throw new HttpError(403, ERROR_CODES.READ_ONLY, `The connection "${conn.name}" is read-only`);
  return conn;
}

export async function exec(ctx: JobRun, session: DriverSession, statements: string[]) {
  let affected = 0;
  for (const sql of statements) {
    if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
    const r = await session.query(sql, [], { signal: ctx.signal });
    affected += r.affectedRows ?? 0;
  }
  return affected;
}

export interface BatchOptions {
  continueOnError: boolean;
  maxErrors: number;
  /** Whether the engine can roll back a failed batch (all SQL engines can for DML). */
  transactional: boolean;
}

/**
 * Writes row batches: each batch runs in a transaction. When a batch fails and the job continues
 * on errors, the batch is retried row by row so only the bad rows are skipped (and logged).
 * `build` turns rows into statements; `apply` can run them itself (e.g. update-then-insert).
 */
export class BatchWriter {
  failed = 0;

  constructor(
    private readonly ctx: JobRun,
    private readonly session: DriverSession,
    private readonly opts: BatchOptions,
    private readonly apply: (rows: WriteValue[][]) => Promise<void>,
    private readonly describe: (row: WriteValue[]) => string,
  ) {}

  async #inTx(fn: () => Promise<void>) {
    if (!this.opts.transactional) return fn();
    await this.session.beginTransaction();
    try {
      await fn();
      await this.session.commit();
    } catch (err) {
      await this.session.rollback().catch(() => undefined);
      throw err;
    }
  }

  /** Returns how many rows of the batch were written. */
  async write(rows: WriteValue[][]): Promise<number> {
    if (!rows.length) return 0;
    try {
      await this.#inTx(() => this.apply(rows));
      return rows.length;
    } catch (err) {
      if (this.ctx.signal.aborted || !this.opts.continueOnError) throw err;
    }
    let ok = 0;
    for (const row of rows) {
      try {
        await this.#inTx(() => this.apply([row]));
        ok++;
      } catch (err) {
        if (this.ctx.signal.aborted) throw err;
        this.failed++;
        const e = toApiErrorBody(err);
        this.ctx.log('error', e.dbError?.message ?? e.message, this.describe(row));
        if (this.failed >= this.opts.maxErrors)
          throw new HttpError(
            422,
            ERROR_CODES.DB_ERROR,
            `Stopped after ${this.failed} failed rows`,
          );
      }
    }
    return ok;
  }
}
