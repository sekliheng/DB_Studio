import { randomUUID } from 'node:crypto';
import oracledb from 'oracledb';
import { DriverError } from '../common/errors.js';
import { toCell } from '../common/values.js';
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
import { explainOracle } from './explain.js';

type Meta = oracledb.Metadata<unknown>;

export function toOracleError(err: unknown, statement?: string): DriverError {
  if (err instanceof DriverError) return err;
  const e = err as { message?: string; errorNum?: number; offset?: number; code?: string };
  return new DriverError({
    message: e.message ?? String(err),
    code: e.errorNum ? `ORA-${String(e.errorNum).padStart(5, '0')}` : e.code,
    statement,
    // Oracle reports a 0-based offset into the statement (0 also means "unknown").
    position: statement && e.offset ? e.offset + 1 : undefined,
    cause: err,
  });
}

/** host:port/service, or a full connect descriptor / EZConnect string in the options. */
function connectString(config: ConnectionConfig): string {
  const o = config.options ?? {};
  if (typeof o.connectString === 'string' && o.connectString) return o.connectString;
  const proto = config.ssl && config.ssl.mode !== 'disable' ? 'tcps://' : '';
  const host = config.host ?? '127.0.0.1';
  const port = config.port ?? 1521;
  if (typeof o.sid === 'string' && o.sid)
    return `(DESCRIPTION=(ADDRESS=(PROTOCOL=${proto ? 'TCPS' : 'TCP'})(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${o.sid})))`;
  return `${proto}${host}:${port}/${config.database || (o.serviceName as string) || 'FREEPDB1'}`;
}

/** Server-side conversions (TO_CHAR, implicit casts in filters) use ISO-like formats. */
const NLS = [
  "ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY-MM-DD HH24:MI:SS'",
  "ALTER SESSION SET NLS_TIMESTAMP_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF'",
  "ALTER SESSION SET NLS_TIMESTAMP_TZ_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF TZH:TZM'",
  "ALTER SESSION SET NLS_NUMERIC_CHARACTERS = '.,'",
];

export async function openOracleSession(config: ConnectionConfig): Promise<OracleSession> {
  let conn: oracledb.Connection;
  try {
    conn = await oracledb.getConnection({
      user: config.user,
      password: config.password,
      connectString: connectString(config),
      connectTimeout: Math.ceil((config.connectTimeoutMs ?? 10_000) / 1000),
      expireTime: config.keepAliveIntervalMs
        ? Math.ceil(config.keepAliveIntervalMs / 60_000)
        : undefined,
      sslServerDNMatch: config.ssl?.mode === 'verify-full',
    });
  } catch (err) {
    throw toOracleError(err);
  }
  conn.module = 'DBStudio';
  conn.callTimeout = config.queryTimeoutMs || 0;
  const session = new OracleSession(conn, config.readOnly === true);
  try {
    for (const s of NLS) await conn.execute(s);
    for (const s of config.initSql ?? []) if (s.trim()) await session.query(s);
  } catch (err) {
    await conn.close().catch(() => undefined);
    throw toOracleError(err);
  }
  return session;
}

/** DB type name → grid family. */
export function oracleFamily(t: string): ResultColumn['family'] {
  if (/^(NUMBER|BINARY_FLOAT|BINARY_DOUBLE|FLOAT)/.test(t)) return 'number';
  if (/^DATE/.test(t) || /^TIMESTAMP/.test(t)) return 'datetime';
  if (/^(RAW|LONG RAW|BLOB|BFILE)/.test(t)) return 'binary';
  if (/^BOOLEAN/.test(t)) return 'boolean';
  if (/^JSON/.test(t)) return 'json';
  if (/CHAR|CLOB|LONG|ROWID/.test(t)) return 'string';
  return 'other';
}

const typeOf = (m: Meta) => (m.dbTypeName ?? '').toUpperCase();

function columns(meta: Meta[] | undefined): ResultColumn[] {
  return (meta ?? []).map((m) => ({
    name: m.name,
    dataType: typeOf(m).toLowerCase(),
    family: oracleFamily(typeOf(m)),
    nullable: m.nullable,
  }));
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/**
 * Thin mode returns DATE and TIMESTAMP as JS Dates holding the stored wall-clock time in the
 * local zone, so they are printed from the local fields; zoned timestamps keep their instant.
 */
function dateText(v: Date, t: string): string {
  if (/TIME ZONE/.test(t)) return v.toISOString();
  const ms = v.getMilliseconds();
  return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}${ms ? `.${pad(ms, 3)}` : ''}`;
}

/** NUMBER arrives as text (no precision loss); up to 15 significant digits it becomes a number. */
function cell(v: unknown, t: string): CellValue {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : dateText(v, t);
  if (typeof v === 'string' && t === 'NUMBER') {
    const digits = v.replace(/[-+.]/g, '').replace(/^0+/, '');
    return digits.length <= 15 ? Number(v) : v;
  }
  return toCell(v);
}

/** NUMBER as text and LOBs fetched inline; dates are formatted by `cell`. */
const fetchTypeHandler = (m: Meta) => {
  const t = m.dbType;
  if (t === oracledb.DB_TYPE_NUMBER) return { type: oracledb.STRING };
  if (t === oracledb.DB_TYPE_CLOB || t === oracledb.DB_TYPE_NCLOB) return { type: oracledb.STRING };
  if (t === oracledb.DB_TYPE_BLOB) return { type: oracledb.BUFFER };
  return undefined;
};

/** PL/SQL blocks and stored-code DDL keep their final semicolon; plain SQL must not have one. */
export function oracleStatement(sql: string): string {
  const t = sql
    .trim()
    .replace(/\n\/\s*$/, '')
    .trim();
  const plsql =
    /^(DECLARE|BEGIN|CREATE\s+(OR\s+REPLACE\s+)?(EDITIONABLE\s+|NONEDITIONABLE\s+)?(FUNCTION|PROCEDURE|PACKAGE|TRIGGER|TYPE)\b)/i.test(
      t,
    );
  return plsql ? t : t.replace(/;\s*$/, '');
}

const STORED_CODE =
  /^\s*CREATE\s+(OR\s+REPLACE\s+)?(?:EDITIONABLE\s+|NONEDITIONABLE\s+)?(?:FUNCTION|PROCEDURE|PACKAGE(?:\s+BODY)?|TRIGGER|TYPE(?:\s+BODY)?|VIEW)\s+((?:"[^"]+"|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|[\w$#]+))?)/i;
const TX_END = /^\s*(COMMIT|ROLLBACK)\b(?!\s+TO)/i;
const DDL =
  /^\s*(CREATE|ALTER|DROP|TRUNCATE|RENAME|GRANT|REVOKE|COMMENT|ANALYZE|PURGE|FLASHBACK)\b/i;
const WRITE = /^\s*(INSERT|UPDATE|DELETE|MERGE|LOCK|SELECT[\s\S]+FOR\s+UPDATE)\b/i;

export class OracleSession implements DriverSession {
  readonly id = randomUUID();
  #inTx = false;
  #tail: Promise<unknown> = Promise.resolve();
  readonly #running = new Set<string>();
  readonly #earlyCancel = new Set<string>();

  constructor(
    readonly conn: oracledb.Connection,
    private readonly readOnly: boolean,
  ) {}

  /**
   * Oracle starts a transaction with the first change. Outside an explicit transaction each
   * statement is committed right away (auto-commit), like the other engines.
   */
  get inTransaction(): boolean {
    return this.#inTx;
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

  #track(sql: string): void {
    if (TX_END.test(sql) || DDL.test(sql)) this.#inTx = false; // DDL commits implicitly
  }

  #guard(sql: string): void {
    if (this.readOnly && (WRITE.test(sql) || DDL.test(sql)))
      throw new DriverError({
        message: 'This connection is read-only.',
        code: 'READ_ONLY',
        statement: sql,
      });
  }

  async ping(): Promise<void> {
    await this.#exclusive(() => this.conn.ping());
  }

  query(text: string, params: unknown[] = [], opts: QueryOptions = {}): Promise<QueryResult> {
    return this.#exclusive(() => this.#query(text, params, opts));
  }

  async #query(text: string, params: unknown[], opts: QueryOptions): Promise<QueryResult> {
    const queryId = opts.queryId ?? randomUUID();
    if (opts.signal?.aborted || this.#earlyCancel.delete(queryId))
      throw new DriverError({ message: 'Query cancelled', code: 'ECANCEL', statement: text });
    const stmt = oracleStatement(text);
    this.#guard(stmt);
    const started = performance.now();
    this.#running.add(queryId);
    const onAbort = () => void this.conn.break().catch(() => undefined);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const limit = opts.maxRows ?? 0;
      const r = await this.conn.execute(stmt, params as oracledb.BindParameters, {
        outFormat: oracledb.OUT_FORMAT_ARRAY,
        autoCommit: !this.#inTx,
        fetchTypeHandler,
        // One extra row shows whether the result was cut.
        maxRows: limit ? limit + 1 : 0,
      });
      this.#track(stmt);
      await this.#compileErrors(stmt, r as { warning?: { errorNum?: number; code?: string } });
      const meta = r.metaData as Meta[] | undefined;
      const types = (meta ?? []).map(typeOf);
      const raw = (r.rows ?? []) as unknown[][];
      const rows = (limit ? raw.slice(0, limit) : raw).map((row) =>
        row.map((v, i) => cell(v, types[i]!)),
      );
      return {
        columns: columns(meta),
        rows,
        affectedRows: meta ? undefined : r.rowsAffected,
        truncated: limit > 0 && raw.length > limit,
        durationMs: performance.now() - started,
      };
    } catch (err) {
      throw toOracleError(err, stmt);
    } finally {
      this.#running.delete(queryId);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * CREATE of PL/SQL that does not compile succeeds with a warning (NJS-700 in thin mode,
   * ORA-24344 in thick mode) and leaves an
   * invalid object; report it as an error with the compiler messages so designers show them.
   */
  async #compileErrors(
    stmt: string,
    r: { warning?: { errorNum?: number; code?: string } },
  ): Promise<void> {
    if (r.warning?.code !== 'NJS-700' && r.warning?.errorNum !== 24344) return;
    const m = STORED_CODE.exec(stmt);
    const parts = (m?.[2] ?? '').match(/"[^"]+"|[^.]+/g) ?? [];
    const name = (p: string) => (p.startsWith('"') ? p.slice(1, -1) : p.toUpperCase());
    const objName = parts.length ? name(parts[parts.length - 1]!) : '';
    const objOwner = parts.length > 1 ? name(parts[0]!) : null;
    const errs =
      (
        await this.conn.execute<{ LINE: number; POSITION: number; TEXT: string }>(
          `SELECT line, position, text FROM all_errors
          WHERE owner = NVL(:1, SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')) AND name = :2 AND attribute = 'ERROR'
          ORDER BY sequence`,
          [objOwner, objName],
          { outFormat: oracledb.OUT_FORMAT_OBJECT },
        )
      ).rows ?? [];
    throw new DriverError({
      message: [
        `${objName} was created with compilation errors:`,
        ...errs.map((e) => `  line ${e.LINE}, column ${e.POSITION}: ${e.TEXT.trim()}`),
      ].join('\n'),
      code: 'ORA-24344',
      statement: stmt,
    });
  }

  /** Object rows for metadata queries (`:1`, `:2` … binds). */
  rows<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    return this.#exclusive(async () => {
      try {
        const r = await this.conn.execute(text, params as oracledb.BindParameters, {
          outFormat: oracledb.OUT_FORMAT_OBJECT,
          fetchTypeHandler: (m: Meta) =>
            m.dbType === oracledb.DB_TYPE_CLOB || m.dbType === oracledb.DB_TYPE_LONG
              ? { type: oracledb.STRING }
              : undefined,
        });
        return (r.rows ?? []) as T[];
      } catch (err) {
        throw toOracleError(err, text);
      }
    });
  }

  /** Run without auto-commit inside the session queue (explain uses it). */
  async raw(
    text: string,
    params: unknown[] = [],
  ): Promise<oracledb.Result<Record<string, unknown>>> {
    try {
      return await this.conn.execute(text, params as oracledb.BindParameters, {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
    } catch (err) {
      throw toOracleError(err, text);
    }
  }

  runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.#exclusive(fn);
  }

  stream(text: string, params: unknown[] = [], opts: StreamOptions = {}): QueryStream {
    return { [Symbol.asyncIterator]: () => this.#streamRows(text, params, opts) };
  }

  async *#streamRows(
    text: string,
    params: unknown[],
    opts: StreamOptions,
  ): AsyncGenerator<StreamEvent> {
    const release = await this.#lock();
    const queryId = opts.queryId ?? randomUUID();
    const started = performance.now();
    const stmt = oracleStatement(text);
    let rs: oracledb.ResultSet<unknown[]> | undefined;
    const onAbort = () => void this.conn.break().catch(() => undefined);
    try {
      if (opts.signal?.aborted || this.#earlyCancel.delete(queryId))
        throw new DriverError({ message: 'Query cancelled', code: 'ECANCEL', statement: stmt });
      this.#guard(stmt);
      this.#running.add(queryId);
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const batch = opts.batchSize ?? 500;
      let r: oracledb.Result<unknown[]>;
      try {
        r = await this.conn.execute<unknown[]>(stmt, params as oracledb.BindParameters, {
          outFormat: oracledb.OUT_FORMAT_ARRAY,
          autoCommit: !this.#inTx,
          resultSet: true,
          fetchArraySize: batch,
          fetchTypeHandler,
        });
      } catch (err) {
        throw toOracleError(err, stmt);
      }
      this.#track(stmt);
      if (!r.resultSet) {
        yield {
          kind: 'done',
          affectedRows: r.rowsAffected,
          durationMs: performance.now() - started,
        };
        return;
      }
      rs = r.resultSet;
      const meta = r.metaData as Meta[];
      const types = meta.map(typeOf);
      yield { kind: 'columns', columns: columns(meta) };
      for (;;) {
        let rows: unknown[][];
        try {
          rows = await rs.getRows(batch);
        } catch (err) {
          throw toOracleError(err, stmt);
        }
        if (rows.length)
          yield { kind: 'rows', rows: rows.map((row) => row.map((v, i) => cell(v, types[i]!))) };
        if (rows.length < batch) break;
      }
      yield { kind: 'done', durationMs: performance.now() - started };
    } finally {
      this.#running.delete(queryId);
      opts.signal?.removeEventListener('abort', onAbort);
      await rs?.close().catch(() => undefined);
      release();
    }
  }

  async cancel(queryId: string): Promise<void> {
    if (this.#running.has(queryId)) await this.conn.break().catch(() => undefined);
    else this.#earlyCancel.add(queryId);
  }

  explain(text: string): Promise<ExplainResult> {
    return this.#exclusive(() => explainOracle(this, oracleStatement(text)));
  }

  async beginTransaction(): Promise<void> {
    await this.#exclusive(async () => {
      this.#inTx = true;
    });
  }
  async commit(): Promise<void> {
    await this.#exclusive(async () => {
      await this.conn.commit();
      this.#inTx = false;
    });
  }
  async rollback(): Promise<void> {
    await this.#exclusive(async () => {
      await this.conn.rollback();
      this.#inTx = false;
    });
  }

  /** Oracle schemas are users; CURRENT_SCHEMA sets the default for unqualified names. */
  async setContext(path: ObjectPath): Promise<void> {
    if (path.schema)
      await this.query(`ALTER SESSION SET CURRENT_SCHEMA = ${oracleQuote(path.schema)}`);
  }

  async close(): Promise<void> {
    await this.conn.rollback().catch(() => undefined);
    await this.conn.close().catch(() => undefined);
  }
}

export function oracleQuote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
