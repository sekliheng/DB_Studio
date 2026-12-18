import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { DriverError } from '../common/errors.js';
import { toCell } from '../common/values.js';
import type {
  CellValue,
  ConnectionConfig,
  DriverSession,
  ExplainResult,
  ObjectPath,
  PlanNode,
  QueryOptions,
  QueryResult,
  QueryStream,
  ResultColumn,
  StreamEvent,
  StreamOptions,
} from '../types.js';

type Row = Record<string, unknown>;

/** node:sqlite errors carry `errstr` ("no such table…") and the numeric `errcode`. */
export function toSqliteError(err: unknown, statement?: string): DriverError {
  if (err instanceof DriverError) return err;
  const e = err as { message?: string; errstr?: string; errcode?: number; code?: string };
  return new DriverError({
    message: e.message ?? String(err),
    code: e.errcode != null ? `SQLITE_${e.errcode}` : e.code,
    detail: e.errstr,
    statement,
    cause: err,
  });
}

/** Result column from a prepared statement: declared type when the column comes from a table. */
function family(declared: string): ResultColumn['family'] {
  const t = declared.toLowerCase();
  if (!t) return 'other';
  if (/int/.test(t)) return 'number';
  if (/char|clob|text/.test(t)) return 'string';
  if (/blob/.test(t)) return 'binary';
  if (/real|floa|doub|num|dec/.test(t)) return 'number';
  if (/bool/.test(t)) return 'boolean';
  if (/datetime|timestamp/.test(t)) return 'datetime';
  if (/date/.test(t)) return 'date';
  if (/time/.test(t)) return 'time';
  if (/json/.test(t)) return 'json';
  return 'other';
}

function columnsOf(stmt: StatementSync): ResultColumn[] {
  return stmt.columns().map((c) => ({
    name: c.name,
    dataType: (c.type ?? '').toLowerCase(),
    family: family(c.type ?? ''),
    table: c.table ?? undefined,
  }));
}

/** SQLite integers come back as bigint (no precision loss); small ones become numbers. */
function cell(v: unknown): CellValue {
  if (typeof v === 'bigint')
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : v.toString();
  return toCell(v);
}

const toCells = (row: unknown[]) => row.map(cell);

/** Convert JS params for node:sqlite (booleans and undefined are not accepted). */
function bindable(params: unknown[]): (string | number | bigint | null | Uint8Array)[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'number' || typeof p === 'bigint' || typeof p === 'string') return p;
    if (p instanceof Uint8Array) return p;
    if (p instanceof Date) return p.toISOString();
    return JSON.stringify(p);
  });
}

const yieldToEventLoop = () => new Promise<void>((r) => setImmediate(r));

export async function openSqliteSession(config: ConnectionConfig): Promise<SqliteSession> {
  const path = config.filePath?.trim();
  if (!path)
    throw new DriverError({ message: 'Choose the SQLite database file.', code: 'NO_FILE' });
  if (path !== ':memory:' && !isAbsolute(path))
    throw new DriverError({
      message: 'The database file path must be absolute.',
      code: 'BAD_PATH',
    });
  if (path !== ':memory:' && !existsSync(path) && config.options?.createIfMissing !== true)
    throw new DriverError({
      message: `The file ${path} does not exist. Tick “Create the file” to start a new database.`,
      code: 'NO_FILE',
    });
  try {
    const db = new DatabaseSync(path, {
      readOnly: Boolean(config.readOnly),
      enableForeignKeyConstraints: true,
      timeout: config.queryTimeoutMs ? Math.min(config.queryTimeoutMs, 30_000) : 5_000,
    });
    const session = new SqliteSession(db, path);
    for (const sql of config.initSql ?? []) await session.query(sql);
    return session;
  } catch (err) {
    throw toSqliteError(err);
  }
}

/**
 * One SQLite database handle. node:sqlite is synchronous: rows are read in batches and the event
 * loop gets a turn between batches, which is when Stop takes effect (a single long step, like a
 * big sort, cannot be interrupted).
 */
export class SqliteSession implements DriverSession {
  readonly id = randomUUID();
  #inTx = false;
  readonly #cancelled = new Set<string>();

  constructor(
    readonly db: DatabaseSync,
    readonly path: string,
  ) {}

  get inTransaction(): boolean {
    return this.#inTx;
  }

  async ping(): Promise<void> {
    this.db.prepare('SELECT 1').get();
  }

  #prepare(sql: string): StatementSync {
    try {
      const stmt = this.db.prepare(sql);
      stmt.setReadBigInts(true);
      return stmt;
    } catch (err) {
      throw toSqliteError(err, sql);
    }
  }

  #track(sql: string): void {
    const s = sql.trim().toUpperCase();
    if (/^BEGIN/.test(s)) this.#inTx = true;
    else if (/^(COMMIT|END|ROLLBACK)(\s|;|$)/.test(s) && !/^ROLLBACK\s+TO/.test(s))
      this.#inTx = false;
  }

  async query(sql: string, params: unknown[] = [], opts: QueryOptions = {}): Promise<QueryResult> {
    const started = performance.now();
    const stmt = this.#prepare(sql);
    try {
      const cols = columnsOf(stmt);
      if (!cols.length) {
        const r = stmt.run(...bindable(params));
        this.#track(sql);
        return {
          columns: [],
          rows: [],
          affectedRows: Number(r.changes),
          truncated: false,
          durationMs: performance.now() - started,
        };
      }
      stmt.setReturnArrays(true);
      const limit = opts.maxRows ?? Infinity;
      const rows: CellValue[][] = [];
      let truncated = false;
      for (const row of stmt.iterate(...bindable(params))) {
        if (rows.length >= limit) {
          truncated = true;
          break;
        }
        rows.push(toCells(row as unknown as unknown[]));
      }
      return { columns: cols, rows, truncated, durationMs: performance.now() - started };
    } catch (err) {
      throw toSqliteError(err, sql);
    }
  }

  /** Object rows for internal metadata queries. */
  rows<T = Row>(sql: string, params: unknown[] = []): T[] {
    try {
      return this.db.prepare(sql).all(...bindable(params)) as T[];
    } catch (err) {
      throw toSqliteError(err, sql);
    }
  }

  stream(sql: string, params: unknown[] = [], opts: StreamOptions = {}): QueryStream {
    return { [Symbol.asyncIterator]: () => this.#streamRows(sql, params, opts) };
  }

  async *#streamRows(
    sql: string,
    params: unknown[],
    opts: StreamOptions,
  ): AsyncGenerator<StreamEvent> {
    const started = performance.now();
    const queryId = opts.queryId ?? randomUUID();
    const batchSize = opts.batchSize ?? 500;
    const stmt = this.#prepare(sql);
    const stopped = () => opts.signal?.aborted || this.#cancelled.has(queryId);
    try {
      const cols = columnsOf(stmt);
      if (!cols.length) {
        const r = stmt.run(...bindable(params));
        this.#track(sql);
        yield {
          kind: 'done',
          affectedRows: Number(r.changes),
          durationMs: performance.now() - started,
        };
        return;
      }
      stmt.setReturnArrays(true);
      yield { kind: 'columns', columns: cols };
      const it = stmt.iterate(...bindable(params));
      let batch: CellValue[][] = [];
      try {
        for (const row of it) {
          batch.push(toCells(row as unknown as unknown[]));
          if (batch.length >= batchSize) {
            yield { kind: 'rows', rows: batch };
            batch = [];
            await yieldToEventLoop();
            if (stopped()) return;
          }
        }
      } finally {
        it.return?.();
      }
      if (batch.length) yield { kind: 'rows', rows: batch };
      yield { kind: 'done', durationMs: performance.now() - started };
    } catch (err) {
      throw toSqliteError(err, sql);
    } finally {
      this.#cancelled.delete(queryId);
    }
  }

  async cancel(queryId: string): Promise<void> {
    this.#cancelled.add(queryId);
  }

  async explain(sql: string): Promise<ExplainResult> {
    const rows = this.rows<{ id: bigint | number; parent: bigint | number; detail: string }>(
      `EXPLAIN QUERY PLAN ${sql.trim().replace(/;$/, '')}`,
    );
    return {
      root: planTree(rows),
      raw: rows.map((r) => `${r.id} ${r.parent} ${r.detail}`).join('\n'),
    };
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

  /** One file, so there is no context to switch (attached databases are qualified instead). */
  async setContext(_path: ObjectPath): Promise<void> {}

  async close(): Promise<void> {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }
}

/** EXPLAIN QUERY PLAN rows (id, parent, detail) as a tree under a synthetic root. */
export function planTree(
  rows: { id: bigint | number; parent: bigint | number; detail: string }[],
): PlanNode {
  const root: PlanNode = { id: '0', operation: 'QUERY PLAN', details: {}, children: [] };
  const byId = new Map<string, PlanNode>([['0', root]]);
  for (const r of rows) {
    const detail = String(r.detail);
    const m =
      /^(SCAN|SEARCH|USE TEMP B-TREE|CO-ROUTINE|MATERIALIZE|COMPOUND QUERY|LEFT-MOST SUBQUERY|UNION ALL|UNION USING TEMP B-TREE|CORRELATED SCALAR SUBQUERY|SCALAR SUBQUERY|MULTI-INDEX OR|INDEX)\s*(\S+)?/.exec(
        detail,
      );
    const node: PlanNode = {
      id: String(r.id),
      operation: m?.[1] ?? detail,
      object: m?.[1] === 'SCAN' || m?.[1] === 'SEARCH' ? m[2] : undefined,
      details: { detail },
      children: [],
    };
    byId.set(node.id, node);
    (byId.get(String(r.parent)) ?? root).children.push(node);
  }
  return root;
}
