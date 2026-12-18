import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';
import type { Connection, FieldPacket, ResultSetHeader } from 'mysql2/promise';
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
import { mysqlResultColumn, type MysqlField } from './types.js';
import { explainMysql } from './explain.js';

export type MysqlFlavor = 'mysql' | 'mariadb';

export function mysqlConnectOptions(config: ConnectionConfig): mysql.ConnectionOptions {
  const tls = toTlsOptions(config.ssl, (config.options?.servername as string) ?? config.host);
  return {
    host: config.host ?? '127.0.0.1',
    port: config.port ?? 3306,
    user: config.user,
    password: config.password,
    database: config.database || undefined,
    connectTimeout: config.connectTimeoutMs ?? 10_000,
    charset: config.encoding || 'utf8mb4',
    ssl: tls as mysql.SslOptions | undefined,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    multipleStatements: false,
    enableKeepAlive: true,
    keepAliveInitialDelay: config.keepAliveIntervalMs ?? 30_000,
    timezone: 'Z',
  };
}

export function toMysqlError(err: unknown, statement?: string): DriverError {
  if (err instanceof DriverError) return err;
  const e = err as { code?: string; errno?: number; sqlMessage?: string; message?: string };
  const code = e.errno ? `${e.code ?? 'ER'} (${e.errno})` : e.code;
  return new DriverError({
    message: e.sqlMessage ?? e.message ?? String(err),
    code,
    statement,
    cause: err,
  });
}

export async function openMysqlSession(
  config: ConnectionConfig,
  flavor: MysqlFlavor,
): Promise<MysqlSession> {
  let conn: Connection;
  try {
    conn = await mysql.createConnection(mysqlConnectOptions(config));
  } catch (err) {
    throw toMysqlError(err);
  }
  const session = new MysqlSession(conn, config, flavor);
  try {
    // Fresh table statistics in information_schema (MySQL 8 caches them for 24h by default).
    if (flavor === 'mysql') await conn.query('SET SESSION information_schema_stats_expiry = 0');
    if (config.readOnly) await conn.query('SET SESSION TRANSACTION READ ONLY');
    for (const sql of config.initSql ?? []) if (sql.trim()) await conn.query(sql);
  } catch (err) {
    await conn.end().catch(() => undefined);
    throw toMysqlError(err);
  }
  return session;
}

export class MysqlSession implements DriverSession {
  readonly id = randomUUID();
  #inTx = false;
  readonly #running = new Map<string, number>();

  constructor(
    readonly conn: Connection,
    private readonly config: ConnectionConfig,
    readonly flavor: MysqlFlavor,
  ) {}

  get inTransaction(): boolean {
    return this.#inTx;
  }

  get threadId(): number {
    return this.conn.threadId;
  }

  async ping(): Promise<void> {
    try {
      await this.conn.ping();
    } catch (err) {
      throw toMysqlError(err);
    }
  }

  async query(sql: string, params: unknown[] = [], opts: QueryOptions = {}): Promise<QueryResult> {
    const queryId = opts.queryId ?? randomUUID();
    const started = performance.now();
    this.#running.set(queryId, this.conn.threadId);
    const onAbort = () => void this.cancel(queryId);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const [rows, fields] = (await this.conn.query({
        sql,
        rowsAsArray: true,
        timeout: opts.timeoutMs ?? this.config.queryTimeoutMs,
        values: params,
      })) as unknown as [unknown, FieldPacket[] | FieldPacket[][] | undefined];
      this.#trackTransaction(sql);
      return this.#toResult(rows, fields, opts.maxRows, performance.now() - started);
    } catch (err) {
      throw toMysqlError(err, sql);
    } finally {
      this.#running.delete(queryId);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Raw object rows for internal metadata queries. */
  async rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    try {
      const [rows] = await this.conn.query({ sql, values: params });
      return rows as T[];
    } catch (err) {
      throw toMysqlError(err, sql);
    }
  }

  #toResult(
    rows: unknown,
    fields: unknown,
    maxRows: number | undefined,
    durationMs: number,
  ): QueryResult {
    // CALL returns several result sets followed by an OK packet: show the first result set.
    if (Array.isArray(rows) && Array.isArray(fields) && Array.isArray(fields[0])) {
      const idx = rows.findIndex((r) => Array.isArray(r));
      if (idx >= 0) return this.#toResult(rows[idx], fields[idx], maxRows, durationMs);
    }
    if (!Array.isArray(rows)) {
      const h = rows as ResultSetHeader;
      return { columns: [], rows: [], affectedRows: h.affectedRows, truncated: false, durationMs };
    }
    const cols = ((fields as MysqlField[] | undefined) ?? []).map(mysqlResultColumn);
    const limit = maxRows ?? Infinity;
    const out = (rows as unknown[][]).slice(0, limit).map(rowToCells);
    return { columns: cols, rows: out, truncated: rows.length > limit, durationMs };
  }

  #trackTransaction(sql: string): void {
    const s = sql.trim().toUpperCase();
    if (/^(BEGIN|START\s+TRANSACTION)/.test(s)) this.#inTx = true;
    else if (/^(COMMIT|ROLLBACK)(\s|;|$)/.test(s)) this.#inTx = false;
  }

  stream(_sql: string): QueryStream {
    throw new NotSupportedError('Streaming', this.flavor);
  }

  async cancel(queryId: string): Promise<void> {
    const threadId = this.#running.get(queryId);
    if (threadId == null) return;
    const killer = await mysql.createConnection(
      mysqlConnectOptions({ ...this.config, initSql: [] }),
    );
    try {
      await killer.query(`KILL QUERY ${Number(threadId)}`);
    } finally {
      await killer.end().catch(() => undefined);
    }
  }

  explain(sql: string, opts: { analyze?: boolean } = {}): Promise<ExplainResult> {
    return explainMysql(this, sql, opts);
  }

  async beginTransaction(): Promise<void> {
    await this.query('START TRANSACTION');
  }
  async commit(): Promise<void> {
    await this.query('COMMIT');
  }
  async rollback(): Promise<void> {
    await this.query('ROLLBACK');
  }

  async setContext(path: ObjectPath): Promise<void> {
    if (path.database) await this.query(`USE \`${path.database.replace(/`/g, '``')}\``);
  }

  async close(): Promise<void> {
    await this.conn.end().catch(() => this.conn.destroy());
  }
}
