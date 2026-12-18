import { randomUUID } from 'node:crypto';
import sql from 'mssql';
import { DriverError } from '../common/errors.js';
import type {
  CellValue,
  ConnectionConfig,
  DriverSession,
  ExplainResult,
  ObjectPath,
  QueryOptions,
  QueryResult,
  QueryStream,
  ResultColumn,
  StreamEvent,
  StreamOptions,
} from '../types.js';
import { explainMssql } from './explain.js';
import { mssqlCell, mssqlFamily, typeName } from './types.js';

type Column = { name: string; type?: { declaration?: string; name?: string }; nullable?: boolean };

export function toMssqlError(err: unknown, statement?: string): DriverError {
  if (err instanceof DriverError) return err;
  const e = err as {
    message?: string;
    number?: number;
    lineNumber?: number;
    code?: string;
    originalError?: { info?: { number?: number; lineNumber?: number; message?: string } };
    precedingErrors?: { message?: string }[];
  };
  const info = e.originalError?.info;
  const number = e.number ?? info?.number;
  const line = e.lineNumber ?? info?.lineNumber;
  const earlier = (e.precedingErrors ?? []).map((p) => p.message).filter(Boolean);
  return new DriverError({
    message: [...earlier, e.message ?? String(err)].join('\n'),
    code: number != null ? String(number) : e.code,
    statement,
    position: statement && line ? lineStart(statement, line) : undefined,
    cause: err,
  });
}

/** 1-based offset of the first character of `line` (SQL Server reports lines, not offsets). */
function lineStart(text: string, line: number): number | undefined {
  let pos = 0;
  for (let l = 1; l < line; l++) {
    pos = text.indexOf('\n', pos);
    if (pos < 0) return undefined;
    pos++;
  }
  return pos + 1;
}

function poolConfig(config: ConnectionConfig): sql.config {
  const ssl = config.ssl?.mode ?? 'disable';
  return {
    server: config.host ?? '127.0.0.1',
    port: config.port ?? 1433,
    user: config.user,
    password: config.password,
    database: config.database || undefined,
    connectionTimeout: config.connectTimeoutMs ?? 10_000,
    requestTimeout: config.queryTimeoutMs || 0,
    // One physical connection per session: session state (USE, transactions) must stick.
    pool: { min: 0, max: 1, idleTimeoutMillis: 2_147_483_647 },
    options: {
      appName: 'DBStudio',
      encrypt: ssl !== 'disable',
      trustServerCertificate: ssl === 'disable' || ssl === 'prefer' || ssl === 'require',
      serverName: (config.options?.servername as string) || undefined,
      cryptoCredentialsDetails: config.ssl?.ca ? { ca: config.ssl.ca } : undefined,
      useUTC: true,
      enableArithAbort: true,
      instanceName: (config.options?.instanceName as string) || undefined,
    },
  } as sql.config;
}

export async function openMssqlSession(config: ConnectionConfig): Promise<MssqlSession> {
  const pool = new sql.ConnectionPool(poolConfig(config));
  try {
    await pool.connect();
  } catch (err) {
    await pool.close().catch(() => undefined);
    throw toMssqlError(err);
  }
  const session = new MssqlSession(pool);
  pool.on('error', () => session.markBroken());
  try {
    for (const s of config.initSql ?? []) if (s.trim()) await session.query(s);
  } catch (err) {
    await pool.close().catch(() => undefined);
    throw err;
  }
  return session;
}

const TX_WORDS = /\b(BEGIN|COMMIT|ROLLBACK|SAVE)\b/i;

export class MssqlSession implements DriverSession {
  readonly id = randomUUID();
  #broken = false;
  #inTx = false;
  #tail: Promise<unknown> = Promise.resolve();
  readonly #running = new Map<string, sql.Request>();
  readonly #earlyCancel = new Set<string>();

  constructor(readonly pool: sql.ConnectionPool) {}

  get inTransaction(): boolean {
    return this.#inTx;
  }

  markBroken(): void {
    this.#broken = true;
  }

  #exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(fn, fn);
    this.#tail = run.catch(() => undefined);
    return run;
  }

  #lock(): Promise<() => void> {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const ready = this.#tail.then(() => release);
    this.#tail = this.#tail.then(() => held);
    return ready;
  }

  /** Plain SQL runs as a batch (like SSMS); only parameterized metadata uses sp_executesql. */
  #run(req: sql.Request, text: string, params: unknown[]) {
    return params.length ? req.query(text) : req.batch(text);
  }

  #request(params: unknown[]): sql.Request {
    if (this.#broken) throw new DriverError({ message: 'Connection lost', code: 'ECONNRESET' });
    const req = this.pool.request();
    params.forEach((p, i) => req.input(`p${i + 1}`, p as never));
    return req;
  }

  async #refreshTx(): Promise<void> {
    const r = await this.pool.request().batch<{ n: number }>('SELECT @@TRANCOUNT AS n');
    this.#inTx = (r.recordset[0]?.n ?? 0) > 0;
  }

  async ping(): Promise<void> {
    await this.query('SELECT 1');
  }

  query(text: string, params: unknown[] = [], opts: QueryOptions = {}): Promise<QueryResult> {
    return this.#exclusive(() => this.#query(text, params, opts));
  }

  async #query(text: string, params: unknown[], opts: QueryOptions): Promise<QueryResult> {
    const queryId = opts.queryId ?? randomUUID();
    if (opts.signal?.aborted || this.#earlyCancel.delete(queryId))
      throw new DriverError({ message: 'Query cancelled', code: 'ECANCEL', statement: text });
    const started = performance.now();
    const req = this.#request(params);
    req.arrayRowMode = true;
    const messages: string[] = [];
    req.on('info', (i: { message: string }) => messages.length < 200 && messages.push(i.message));
    this.#running.set(queryId, req);
    const onAbort = () => req.cancel();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = (await this.#run(req, text, params)) as unknown as {
        recordsets: (unknown[][] & { columns?: Record<string, Column> | Column[] })[];
        rowsAffected: number[];
      };
      // Scripts are split by the editor; take the last result set that has columns.
      const sets = r.recordsets ?? [];
      const colsOf = (i: number) => Object.values(sets[i]?.columns ?? {}) as Column[];
      let idx = -1;
      for (let i = sets.length - 1; i >= 0; i--)
        if (colsOf(i).length) {
          idx = i;
          break;
        }
      const cols = idx >= 0 ? colsOf(idx) : [];
      const types = cols.map(typeName);
      const limit = opts.maxRows ?? Infinity;
      const raw = idx >= 0 ? (sets[idx] as unknown[][]) : [];
      const rows: CellValue[][] = raw
        .slice(0, limit)
        .map((row) => row.map((v, i) => mssqlCell(v, types[i]!)));
      if (TX_WORDS.test(text)) await this.#refreshTx();
      return {
        columns: cols.map((c, i) => ({
          name: c.name,
          dataType: types[i]!,
          family: mssqlFamily(types[i]!),
          nullable: c.nullable,
        })),
        rows,
        affectedRows: cols.length ? undefined : r.rowsAffected.reduce((a, b) => a + b, 0),
        truncated: raw.length > limit,
        durationMs: performance.now() - started,
        messages: messages.length ? messages : undefined,
      };
    } catch (err) {
      if (this.#inTx || TX_WORDS.test(text)) await this.#refreshTx().catch(() => undefined);
      throw toMssqlError(err, text);
    } finally {
      this.#running.delete(queryId);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Object rows for internal metadata queries (`@p1`, `@p2`, … parameters). */
  rows<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    return this.#exclusive(async () => {
      try {
        const r = await this.#run(this.#request(params), text, params);
        return r.recordset as unknown as T[];
      } catch (err) {
        throw toMssqlError(err, text);
      }
    });
  }

  /** Several result sets from one batch (metadata). */
  sets(text: string, params: unknown[] = []): Promise<Record<string, unknown>[][]> {
    return this.#exclusive(async () => {
      try {
        const r = await this.#run(this.#request(params), text, params);
        return r.recordsets as unknown as Record<string, unknown>[][];
      } catch (err) {
        throw toMssqlError(err, text);
      }
    });
  }

  stream(text: string, params: unknown[] = [], opts: StreamOptions = {}): QueryStream {
    return { [Symbol.asyncIterator]: () => this.#streamRows(text, params, opts) };
  }

  /**
   * tedious pushes rows as events; they are queued and the request is paused while the consumer
   * is behind, so memory stays at about two batches.
   */
  async *#streamRows(
    text: string,
    params: unknown[],
    opts: StreamOptions,
  ): AsyncGenerator<StreamEvent> {
    const release = await this.#lock();
    const queryId = opts.queryId ?? randomUUID();
    const batchSize = opts.batchSize ?? 500;
    const started = performance.now();
    type Ev =
      | { kind: 'cols'; cols: Column[] }
      | { kind: 'row'; row: unknown[] }
      | { kind: 'end' }
      | { kind: 'error'; err: unknown };
    const queue: Ev[] = [];
    let wake: (() => void) | undefined;
    const push = (e: Ev) => {
      queue.push(e);
      wake?.();
    };
    let req: sql.Request | undefined;
    const onAbort = () => req?.cancel();
    let affected = 0;
    const messages: string[] = [];
    try {
      if (opts.signal?.aborted || this.#earlyCancel.delete(queryId))
        throw new DriverError({ message: 'Query cancelled', code: 'ECANCEL', statement: text });
      req = this.#request(params);
      req.stream = true;
      req.arrayRowMode = true;
      req.on('recordset', (cols: Record<string, Column> | Column[]) =>
        push({ kind: 'cols', cols: Array.isArray(cols) ? cols : Object.values(cols) }),
      );
      req.on('row', (row: unknown[]) => {
        push({ kind: 'row', row });
        if (queue.length > batchSize * 2) req!.pause();
      });
      req.on('rowsaffected', (n: number) => (affected += n));
      req.on('info', (i: { message: string }) => messages.length < 200 && messages.push(i.message));
      req.on('error', (err: unknown) => push({ kind: 'error', err }));
      req.on('done', () => push({ kind: 'end' }));
      this.#running.set(queryId, req);
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      void this.#run(req, text, params);

      let types: string[] = [];
      let sentColumns = false;
      let batch: CellValue[][] = [];
      let error: unknown;
      for (;;) {
        if (!queue.length) {
          if (batch.length) {
            yield { kind: 'rows', rows: batch };
            batch = [];
          }
          req.resume();
          await new Promise<void>((r) => (wake = r));
          wake = undefined;
          continue;
        }
        const ev = queue.shift()!;
        if (ev.kind === 'cols') {
          // Scripts are split by the editor; a later result set replaces an earlier one.
          if (sentColumns) continue;
          sentColumns = true;
          types = ev.cols.map(typeName);
          yield {
            kind: 'columns',
            columns: ev.cols.map((c, i) => ({
              name: c.name,
              dataType: types[i]!,
              family: mssqlFamily(types[i]!),
              nullable: c.nullable,
            })) satisfies ResultColumn[],
          };
        } else if (ev.kind === 'row') {
          batch.push(ev.row.map((v, i) => mssqlCell(v, types[i]!)));
          if (batch.length >= batchSize) {
            yield { kind: 'rows', rows: batch };
            batch = [];
          }
        } else if (ev.kind === 'error') {
          error ??= ev.err;
        } else {
          if (error) throw toMssqlError(error, text);
          if (batch.length) yield { kind: 'rows', rows: batch };
          if (TX_WORDS.test(text)) await this.#refreshTx();
          yield {
            kind: 'done',
            affectedRows: sentColumns ? undefined : affected,
            durationMs: performance.now() - started,
            messages: messages.length ? messages : undefined,
          };
          return;
        }
      }
    } finally {
      this.#running.delete(queryId);
      opts.signal?.removeEventListener('abort', onAbort);
      // Stopped early: cancel the request and wait for tedious to finish with it.
      if (req && queue.at(-1)?.kind !== 'end') {
        req.cancel();
        req.resume();
        await new Promise<void>((r) => {
          if (queue.some((e) => e.kind === 'end')) return r();
          req!.once('done', () => r());
          setTimeout(r, 5000).unref();
        });
      }
      if (this.#inTx || TX_WORDS.test(text)) await this.#refreshTx().catch(() => undefined);
      release();
    }
  }

  async cancel(queryId: string): Promise<void> {
    const req = this.#running.get(queryId);
    if (req) req.cancel();
    else this.#earlyCancel.add(queryId);
  }

  explain(text: string, opts: { analyze?: boolean } = {}): Promise<ExplainResult> {
    return this.#exclusive(() => explainMssql(this, text, opts));
  }

  /** Run a batch outside the queue (callers already hold it). */
  async raw(text: string): Promise<sql.IResult<unknown>> {
    try {
      return await this.#request([]).batch(text);
    } catch (err) {
      throw toMssqlError(err, text);
    }
  }

  async beginTransaction(): Promise<void> {
    await this.query('BEGIN TRANSACTION');
  }
  async commit(): Promise<void> {
    await this.query('COMMIT TRANSACTION');
  }
  async rollback(): Promise<void> {
    await this.query('IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION');
  }

  /** USE switches database; SQL Server has no per-session schema search path. */
  async setContext(path: ObjectPath): Promise<void> {
    if (path.database) await this.query(`USE ${mssqlQuote(path.database)}`);
  }

  async close(): Promise<void> {
    await this.pool.close().catch(() => undefined);
  }
}

export function mssqlQuote(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}
