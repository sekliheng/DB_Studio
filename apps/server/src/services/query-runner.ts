import type { FastifyBaseLogger } from 'fastify';
import { classifyStatement, isWrite, splitStatements, type Dialect } from '@dbstudio/sql-tools';
import { DriverError, type DriverSession } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type ConfirmReason,
  type Engine,
  type ServerMessage,
  type queryRunSchema,
} from '@dbstudio/shared';
import type { z } from 'zod';
import type { AppDb } from '../db/client.js';
import { queryHistory } from '../db/schema.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import type { ConnectionService } from './connections.js';
import type { SessionPool } from './pool.js';

type RunRequest = z.output<typeof queryRunSchema>;
type Send = (msg: ServerMessage) => void;

const HISTORY_SQL_LIMIT = 64 * 1024;

export interface StatementPlan {
  index: number;
  sql: string;
  offset: number;
  reasons: ConfirmReason[];
  write: boolean;
}

/** Which statements need confirmation, and is any write refused by read-only mode? */
export function planStatements(
  sql: string,
  dialect: Dialect,
  conn: { isProduction: boolean },
): StatementPlan[] {
  return splitStatements(sql, dialect).map((s, index) => {
    const c = classifyStatement(s.sql, dialect);
    const reasons: ConfirmReason[] = [];
    if (c.destructive) reasons.push(c.destructive);
    if (conn.isProduction && isWrite(c)) reasons.push('production');
    return { index, sql: s.sql, offset: s.start, reasons, write: isWrite(c) };
  });
}

/**
 * Runs SQL from editor tabs: splits the script, enforces read-only/production/destructive rules,
 * streams results in batches (bounded by maxRows) and records history.
 */
export class QueryRunner {
  readonly #runs = new Map<string, AbortController>();
  readonly #busySessions = new Set<string>();
  /** Cancels that arrived before their run was registered (Stop clicked right after Run). */
  readonly #earlyCancels = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly deps: {
      db: AppDb;
      pool: SessionPool;
      connections: ConnectionService;
      log: FastifyBaseLogger;
    },
  ) {}

  cancel(userId: string, runId: string): void {
    const key = `${userId}|${runId}`;
    const run = this.#runs.get(key);
    if (run) return run.abort();
    // The run may still be starting: remember the cancel for a minute.
    if (!this.#earlyCancels.has(key)) {
      const timer = setTimeout(() => this.#earlyCancels.delete(key), 60_000);
      timer.unref();
      this.#earlyCancels.set(key, timer);
    }
  }

  cancelAll(userId: string, runIds: Iterable<string>): void {
    for (const id of runIds) this.cancel(userId, id);
  }

  async run(
    userId: string,
    req: RunRequest,
    send: Send,
    opts: { forceReadOnly?: boolean } = {},
  ): Promise<void> {
    const started = performance.now();
    const fail = (error: ReturnType<typeof toApiErrorBody>, index?: number, offset?: number) =>
      send({ type: 'query.error', runId: req.runId, index, offset, error });
    const done = (executed: number, failed: number, cancelled: boolean, inTransaction: boolean) =>
      send({
        type: 'query.done',
        runId: req.runId,
        durationMs: performance.now() - started,
        executed,
        failed,
        cancelled,
        inTransaction,
      });

    let conn;
    try {
      conn = await this.deps.connections.get(userId, req.connectionId);
    } catch (err) {
      fail(toApiErrorBody(err));
      return done(0, 1, false, false);
    }
    const dialect = conn.engine as Dialect;
    const plan = planStatements(req.sql, dialect, conn);
    if (!plan.length) return done(0, 0, false, false);

    const blocked = conn.readOnly || opts.forceReadOnly ? plan.find((p) => p.write) : undefined;
    if (blocked) {
      fail(
        {
          code: ERROR_CODES.READ_ONLY,
          message: 'This connection is read-only; the statement would change data or structure.',
          dbError: { message: 'Read-only connection', statement: blocked.sql },
        },
        blocked.index,
        blocked.offset,
      );
      return done(0, 1, false, false);
    }
    const needConfirm = plan.filter((p) => p.reasons.length);
    if (needConfirm.length && !req.confirmed) {
      send({
        type: 'query.confirm',
        runId: req.runId,
        items: needConfirm.map((p) => ({ index: p.index, sql: p.sql, reasons: p.reasons })),
      });
      return;
    }

    const sessionId = `${userId}|${req.connectionId}|${req.sessionKey}`;
    if (this.#busySessions.has(sessionId)) {
      fail({ code: ERROR_CODES.CONFLICT, message: 'A query is already running in this tab.' });
      return done(0, 1, false, false);
    }
    const controller = new AbortController();
    const runKey = `${userId}|${req.runId}`;
    this.#runs.set(runKey, controller);
    const early = this.#earlyCancels.get(runKey);
    if (early) {
      clearTimeout(early);
      this.#earlyCancels.delete(runKey);
      controller.abort();
    }
    this.#busySessions.add(sessionId);
    let executed = 0;
    let failed = 0;
    let inTransaction = false;
    try {
      await this.deps.pool.run(
        userId,
        req.connectionId,
        { sessionKey: req.sessionKey, database: req.database },
        async (session) => {
          if (req.database || req.schema)
            await session.setContext({ database: req.database, schema: req.schema });
          let lastProgress = 0;
          for (const p of plan) {
            if (controller.signal.aborted) break;
            const ok = await this.#statement(
              userId,
              req,
              session,
              p,
              plan.length,
              controller.signal,
              send,
            );
            executed++;
            if (!ok) failed++;
            if (
              req.mode === 'script' &&
              (performance.now() - lastProgress > 200 || p.index === plan.length - 1)
            ) {
              lastProgress = performance.now();
              send({
                type: 'query.progress',
                runId: req.runId,
                done: executed,
                total: plan.length,
                failed,
              });
            }
            if (!ok && req.stopOnError) break;
          }
          inTransaction = session.inTransaction;
        },
      );
    } catch (err) {
      fail(toApiErrorBody(err));
      failed++;
    } finally {
      this.#runs.delete(runKey);
      this.#busySessions.delete(sessionId);
    }
    if (req.mode === 'script')
      await this.#history(
        userId,
        req,
        `-- SQL file: ${plan.length} statements\n${req.sql.slice(0, 2000)}`,
        {
          status: failed ? 'error' : controller.signal.aborted ? 'cancelled' : 'ok',
          durationMs: performance.now() - started,
          rowCount: null,
          error: failed ? `${failed} statement(s) failed` : null,
        },
      );
    done(executed, failed, controller.signal.aborted, inTransaction);
  }

  /** Execute one statement, streaming its result. Returns false on error. */
  async #statement(
    userId: string,
    req: RunRequest,
    session: DriverSession,
    p: StatementPlan,
    total: number,
    signal: AbortSignal,
    send: Send,
  ): Promise<boolean> {
    const { runId } = req;
    const results = req.mode === 'results';
    if (results)
      send({ type: 'query.statement', runId, index: p.index, total, sql: p.sql, offset: p.offset });
    const started = performance.now();
    let rowCount = 0;
    let truncated = false;
    try {
      let affectedRows: number | undefined;
      let messages: string[] | undefined;
      let durationMs = 0;
      const stream = session.stream(p.sql, [], {
        signal,
        batchSize: 500,
        queryId: `${runId}:${p.index}`,
      });
      for await (const e of stream) {
        if (e.kind === 'columns') {
          if (results) send({ type: 'query.columns', runId, index: p.index, columns: e.columns });
          else break; // a SQL file's SELECTs are not shown; stop reading
        } else if (e.kind === 'rows') {
          const room = req.maxRows - rowCount;
          const rows = e.rows.length > room ? e.rows.slice(0, room) : e.rows;
          rowCount += rows.length;
          if (rows.length) send({ type: 'query.rows', runId, index: p.index, rows });
          if (rowCount >= req.maxRows) {
            truncated = true;
            break; // leaving the loop stops the query on the server
          }
        } else {
          affectedRows = e.affectedRows;
          messages = e.messages;
          durationMs = e.durationMs;
        }
      }
      if (signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Query cancelled');
      durationMs ||= performance.now() - started;
      if (results)
        send({
          type: 'query.statementDone',
          runId,
          index: p.index,
          rowCount,
          affectedRows,
          truncated,
          durationMs,
          messages,
        });
      if (results)
        await this.#history(userId, req, p.sql, {
          status: 'ok',
          durationMs,
          rowCount: affectedRows ?? rowCount,
          error: null,
        });
      return true;
    } catch (err) {
      const cancelled = signal.aborted;
      const body = cancelled
        ? { code: ERROR_CODES.CANCELLED, message: 'Query cancelled' }
        : toApiErrorBody(err);
      if (body.dbError && !body.dbError.statement) body.dbError.statement = p.sql;
      send({ type: 'query.error', runId, index: p.index, offset: p.offset, error: body });
      await this.#history(userId, req, p.sql, {
        status: cancelled ? 'cancelled' : 'error',
        durationMs: performance.now() - started,
        rowCount: null,
        error: body.message,
      });
      if (!(err instanceof DriverError) && !(err instanceof HttpError) && !cancelled)
        this.deps.log.warn({ err }, 'unexpected error while running a statement');
      return false;
    }
  }

  async #history(
    userId: string,
    req: RunRequest,
    sql: string,
    r: {
      status: 'ok' | 'error' | 'cancelled';
      durationMs: number;
      rowCount: number | null;
      error: string | null;
    },
  ): Promise<void> {
    try {
      await this.deps.db.insert(queryHistory).values({
        userId,
        connectionId: req.connectionId,
        database: req.database ?? req.schema ?? null,
        sql: sql.slice(0, HISTORY_SQL_LIMIT),
        status: r.status,
        durationMs: Math.round(r.durationMs),
        rowCount: r.rowCount,
        error: r.error?.slice(0, 2000) ?? null,
      });
    } catch (err) {
      this.deps.log.warn({ err }, 'could not record query history');
    }
  }
}

export function engineDialect(engine: Engine): Dialect {
  return engine as Dialect;
}
