import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { DriverError, NotSupportedError } from '../common/errors.js';
import { toTlsOptions } from '../common/tls.js';
import { rowToCells } from '../common/values.js';
import type {
  ConnectionConfig,
  DriverSession,
  ExplainResult,
  ObjectPath,
  QueryOptions,
  QueryResult,
  QueryStream,
} from '../types.js';
import { pgFamily, pgTypes } from './types.js';
import { explainPostgres } from './explain.js';

export function pgClientConfig(config: ConnectionConfig): pg.ClientConfig {
  return {
    host: config.host ?? '127.0.0.1',
    port: config.port ?? 5432,
    user: config.user,
    password: config.password,
    database: config.database || 'postgres',
    ssl: toTlsOptions(config.ssl, (config.options?.servername as string) ?? config.host) ?? false,
    connectionTimeoutMillis: config.connectTimeoutMs ?? 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: config.keepAliveIntervalMs ?? 30_000,
    application_name: 'DBStudio Web',
    client_encoding: config.encoding || undefined,
    types: pgTypes,
  };
}

export function toPgError(err: unknown, statement?: string): DriverError {
  if (err instanceof DriverError) return err;
  const e = err as {
    code?: string;
    message?: string;
    position?: string;
    detail?: string;
    hint?: string;
  };
  const message = [e.message ?? String(err), e.detail, e.hint ? `Hint: ${e.hint}` : undefined]
    .filter(Boolean)
    .join('\n');
  return new DriverError({
    message,
    code: e.code,
    statement,
    position: e.position ? Number(e.position) : undefined,
    detail: e.detail,
    cause: err,
  });
}

export async function openPgSession(config: ConnectionConfig): Promise<PgSession> {
  const client = new pg.Client(pgClientConfig(config));
  try {
    await client.connect();
  } catch (err) {
    throw toPgError(err);
  }
  const session = new PgSession(client, config);
  client.on('error', () => session.markBroken());
  try {
    if (config.readOnly) await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
    if (config.queryTimeoutMs)
      await client.query(`SET statement_timeout = ${Math.floor(config.queryTimeoutMs)}`);
    for (const sql of config.initSql ?? []) if (sql.trim()) await client.query(sql);
  } catch (err) {
    await client.end().catch(() => undefined);
    throw toPgError(err);
  }
  return session;
}

export class PgSession implements DriverSession {
  readonly id = randomUUID();
  #broken = false;
  #typeNames: Map<number, string> | undefined;
  readonly #running = new Set<string>();
  /** pg runs one query at a time per client; queue callers explicitly instead of relying on pg's deprecated implicit queue. */
  #tail: Promise<unknown> = Promise.resolve();

  constructor(
    readonly client: pg.Client,
    private readonly config: ConnectionConfig,
  ) {}

  get inTransaction(): boolean {
    // pg tracks the backend's ReadyForQuery status: 'T' = in transaction, 'E' = failed transaction.
    const status = (this.client as unknown as { _txStatus?: string })._txStatus;
    return status === 'T' || status === 'E';
  }

  get database(): string {
    return this.client.database ?? '';
  }

  markBroken(): void {
    this.#broken = true;
  }

  async ping(): Promise<void> {
    if (this.#broken) throw new DriverError({ message: 'Connection lost', code: '08006' });
    await this.query('SELECT 1');
  }

  #exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(fn, fn);
    this.#tail = run.catch(() => undefined);
    return run;
  }

  async #typeName(oid: number): Promise<string> {
    if (!this.#typeNames) {
      const r = await this.client.query<{ oid: number; name: string }>(
        'SELECT oid::int AS oid, format_type(oid, NULL) AS name FROM pg_type',
      );
      this.#typeNames = new Map(r.rows.map((x) => [x.oid, x.name]));
    }
    return this.#typeNames.get(oid) ?? String(oid);
  }

  query(sql: string, params: unknown[] = [], opts: QueryOptions = {}): Promise<QueryResult> {
    return this.#exclusive(() => this.#query(sql, params, opts));
  }

  async #query(sql: string, params: unknown[], opts: QueryOptions): Promise<QueryResult> {
    if (opts.signal?.aborted)
      throw new DriverError({
        message: 'Query cancelled before it started',
        code: '57014',
        statement: sql,
      });
    if (this.#broken)
      throw new DriverError({ message: 'Connection lost', code: '08006', statement: sql });
    const queryId = opts.queryId ?? randomUUID();
    const started = performance.now();
    this.#running.add(queryId);
    const onAbort = () => void this.cancel(queryId);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await this.client.query({ text: sql, values: params, rowMode: 'array' });
      const durationMs = performance.now() - started;
      // Multi-statement strings return an array of results; the editor splits scripts, so take the last.
      const r = Array.isArray(res)
        ? (res as pg.QueryArrayResult[]).at(-1)!
        : (res as pg.QueryArrayResult);
      const fields = r.fields ?? [];
      const columns = await Promise.all(
        fields.map(async (f) => {
          const dataType = await this.#typeName(f.dataTypeID);
          return { name: f.name, dataType, family: pgFamily(f.dataTypeID, dataType) };
        }),
      );
      const limit = opts.maxRows ?? Infinity;
      const rows = (r.rows ?? []).slice(0, limit).map((row) => rowToCells(row));
      return {
        columns,
        rows,
        affectedRows: fields.length ? undefined : (r.rowCount ?? undefined),
        truncated: (r.rows?.length ?? 0) > limit,
        durationMs,
      };
    } catch (err) {
      throw toPgError(err, sql);
    } finally {
      this.#running.delete(queryId);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Object rows for internal metadata queries. */
  rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.#exclusive(async () => {
      if (this.#broken)
        throw new DriverError({ message: 'Connection lost', code: '08006', statement: sql });
      try {
        const r = await this.client.query(sql, params);
        return r.rows as T[];
      } catch (err) {
        throw toPgError(err, sql);
      }
    });
  }

  stream(_sql: string): QueryStream {
    throw new NotSupportedError('Streaming', 'postgres');
  }

  async cancel(queryId: string): Promise<void> {
    if (!this.#running.has(queryId)) return;
    const pid = (this.client as unknown as { processID?: number }).processID;
    if (!pid) return;
    const killer = new pg.Client(
      pgClientConfig({ ...this.config, database: this.database, initSql: [] }),
    );
    await killer.connect();
    try {
      await killer.query('SELECT pg_cancel_backend($1)', [pid]);
    } finally {
      await killer.end().catch(() => undefined);
    }
  }

  explain(sql: string, opts: { analyze?: boolean } = {}): Promise<ExplainResult> {
    return explainPostgres(this, sql, opts);
  }

  async beginTransaction(): Promise<void> {
    await this.query('BEGIN');
  }
  async commit(): Promise<void> {
    await this.query('COMMIT');
  }
  async rollback(): Promise<void> {
    await this.query('ROLLBACK');
  }

  async setContext(path: ObjectPath): Promise<void> {
    if (path.database && path.database !== this.database) {
      throw new DriverError({
        message: `This session is connected to "${this.database}"; open a session for "${path.database}" instead`,
        code: 'WRONG_DATABASE',
      });
    }
    if (path.schema) await this.query(`SET search_path TO ${pgQuote(path.schema)}, public`);
  }

  async close(): Promise<void> {
    await this.client.end().catch(() => undefined);
  }
}

export function pgQuote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
