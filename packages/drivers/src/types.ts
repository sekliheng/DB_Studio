import type {
  BuilderQuery,
  Engine,
  FilterNode,
  RowChange,
  TableTarget,
  CellValue,
  CompletionTable,
  DriverCapabilities,
  ColumnDef,
  ExplainResult,
  IndexDef,
  WriteValue,
  ObjectPath,
  ObjectRef,
  ObjectSummary,
  ObjectType,
  QueryResult,
  ResultColumn,
  ServerInfo,
  TableStructure,
  ViewDef,
  RoutineDef,
  TriggerDesign,
  EventDef,
  SequenceDef,
  UserDef,
  PrivilegeGrant,
  PrivilegeCatalog,
  ObjectDefinition,
  ProcessInfo,
  ServerStatus,
  ServerVariable,
  MongoAggregate,
  MongoAnalysis,
  MongoChange,
  MongoDocs,
  MongoFind,
  MongoIndex,
  MongoRef,
  RedisChange,
  RedisGet,
  RedisKeyValue,
  RedisReply,
  RedisScan,
  RedisScanResult,
} from '@dbstudio/shared';
import type { SelectInput, SelectPageInput } from './common/dml.js';

export type { SelectInput, SelectPageInput } from './common/dml.js';
export type {
  CellValue,
  CompletionTable,
  CheckDef,
  ColumnDef,
  DriverCapabilities,
  ExplainResult,
  FkAction,
  ForeignKeyDef,
  IndexColumn,
  IndexDef,
  MaintenanceAction,
  ObjectPath,
  ObjectRef,
  ObjectSummary,
  ObjectType,
  PlanNode,
  QueryResult,
  ResultColumn,
  ServerInfo,
  TableStructure,
  TriggerDef,
  FilterNode,
  FilterCondition,
  RowChange,
  SortSpec,
  TableTarget,
  WriteValue,
  ViewDef,
  RoutineDef,
  RoutineParam,
  TriggerDesign,
  EventDef,
  SequenceDef,
  UserDef,
  PrivilegeGrant,
  PrivilegeCatalog,
  PrivilegeLevel,
  ObjectDefinition,
  DesignAction,
  DesignResult,
} from '@dbstudio/shared';

/* ------------------------------------------------------------------------------------------
 * Connection configuration (decrypted, server-side only — never sent to the browser)
 * ---------------------------------------------------------------------------------------- */

export interface SslConfig {
  mode: 'disable' | 'prefer' | 'require' | 'verify-ca' | 'verify-full';
  ca?: string;
  cert?: string;
  key?: string;
  passphrase?: string;
}

export interface SshTunnelConfig {
  host: string;
  port: number;
  username: string;
  auth:
    | { type: 'password'; password: string }
    | { type: 'key'; privateKey: string; passphrase?: string };
}

export interface ConnectionConfig {
  engine: Engine;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  /** SQLite: absolute path of the database file on the server. */
  filePath?: string;
  ssl?: SslConfig;
  ssh?: SshTunnelConfig;
  connectTimeoutMs?: number;
  queryTimeoutMs?: number;
  keepAliveIntervalMs?: number;
  encoding?: string;
  /** Statements executed right after each physical connection is opened. */
  initSql?: string[];
  readOnly?: boolean;
  /** Engine-specific extras (e.g. Oracle service name, Mongo authSource). */
  options?: Record<string, string | number | boolean>;
}

/* ------------------------------------------------------------------------------------------
 * Query execution (server-side only)
 * ---------------------------------------------------------------------------------------- */

export interface QueryOptions {
  /** Hard cap on rows held in memory for non-streaming queries. */
  maxRows?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Client-generated id so `cancel(queryId)` can find it. */
  queryId?: string;
}

/**
 * Streaming query events: `columns` (only for statements that return rows), any number of
 * `rows` batches, then exactly one `done`. The consumer pulls, so memory stays bounded; breaking
 * out of the loop early stops the query and frees the session.
 */
export type StreamEvent =
  | { kind: 'columns'; columns: ResultColumn[] }
  | { kind: 'rows'; rows: CellValue[][] }
  | { kind: 'done'; affectedRows?: number; durationMs: number; messages?: string[] };

export interface StreamOptions extends QueryOptions {
  /** Rows per `rows` event (default 500). */
  batchSize?: number;
}

export type QueryStream = AsyncIterable<StreamEvent>;

/* ------------------------------------------------------------------------------------------
 * DDL generation — pure functions, no I/O. The SQL Preview step shows their output.
 * ---------------------------------------------------------------------------------------- */

export interface TableDiff {
  before: TableStructure;
  after: TableStructure;
  /** Column renames the designer knows about (old name -> new name). */
  renamedColumns?: Record<string, string>;
}

export interface DdlGenerator {
  quoteIdent(name: string): string;
  qualify(ref: { schema?: string; database?: string; name: string }): string;
  buildCreateTable(table: TableStructure): string[];
  buildAlterTable(diff: TableDiff): string[];
  buildDrop(ref: ObjectRef, opts?: { cascade?: boolean; ifExists?: boolean }): string[];
  buildCreateIndex(table: ObjectPath & { name: string }, index: IndexDef): string[];
  buildRename(ref: ObjectRef, newName: string): string[];
  buildTruncate(ref: ObjectRef): string[];
  /** `replace`: the object being edited, when the engine must drop it before re-creating. */
  buildCreateView(view: ViewDef, opts?: { replace?: ObjectRef }): string[];
  buildCreateRoutine(routine: RoutineDef, opts?: { replace?: ObjectRef }): string[];
  buildCreateTrigger(trigger: TriggerDesign, opts?: { replace?: ObjectRef }): string[];
  buildCreateEvent(event: EventDef, opts?: { replace?: ObjectRef }): string[];
  buildSaveSequence(sequence: SequenceDef, before?: SequenceDef): string[];
  buildSaveUser(user: UserDef, before?: UserDef): string[];
  buildPrivilegeChanges(
    user: Pick<UserDef, 'name' | 'host' | 'databaseUsers'>,
    before: PrivilegeGrant[],
    after: PrivilegeGrant[],
  ): string[];
}

/** The table-level part of DdlGenerator (each engine's ddl.ts). */
export type TableDdlGenerator = Pick<
  DdlGenerator,
  | 'quoteIdent'
  | 'qualify'
  | 'buildCreateTable'
  | 'buildAlterTable'
  | 'buildDrop'
  | 'buildCreateIndex'
  | 'buildRename'
  | 'buildTruncate'
>;

/** Builds the data viewer's SQL. Pure, like DdlGenerator; values are rendered as literals. */
export interface DataSqlGenerator {
  buildSelectPage(q: SelectPageInput): string;
  buildCount(q: { table: TableTarget; filter?: FilterNode; where?: string }): string;
  /** Statements for grid edits; `columns` (from getTableStructure) guides value rendering. */
  buildRowChanges(table: TableTarget, changes: RowChange[], columns?: ColumnDef[]): string[];
  /** Unpaged SELECT for streaming a whole table or a filtered part of it. */
  buildSelect(q: SelectInput): string;
  /** Multi-row INSERTs for a bulk load (`columns`: the target's definitions, when known). */
  buildInsertRows(
    table: TableTarget,
    names: string[],
    rows: WriteValue[][],
    columns?: ColumnDef[],
  ): string[];
  buildDeleteAll(table: TableTarget): string;
  /** After loading explicit key values: move identity/serial counters past them. */
  buildAfterLoad(table: TableTarget, columns: ColumnDef[]): string[];
  /** The visual query builder's SELECT. */
  buildQuery(q: BuilderQuery): string;
}

/* ------------------------------------------------------------------------------------------
 * Sessions and the driver itself
 * ---------------------------------------------------------------------------------------- */

/**
 * One physical connection. Query tabs that need transactions get a dedicated session;
 * metadata browsing uses a shared one.
 */
export interface DriverSession {
  readonly id: string;
  ping(): Promise<void>;
  query(sql: string, params?: unknown[], opts?: QueryOptions): Promise<QueryResult>;
  stream(sql: string, params?: unknown[], opts?: StreamOptions): QueryStream;
  cancel(queryId: string): Promise<void>;
  explain(sql: string, opts?: { analyze?: boolean }): Promise<ExplainResult>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  readonly inTransaction: boolean;
  /** Change the current database/schema of this session (USE / search_path). */
  setContext(path: ObjectPath): Promise<void>;
  close(): Promise<void>;
}

export interface DatabaseDriver extends DdlGenerator, DataSqlGenerator {
  readonly engine: Engine;
  readonly capabilities: DriverCapabilities;

  /** Open a session. SSH tunnels are set up by the session pool before this is called. */
  connect(config: ConnectionConfig): Promise<DriverSession>;

  getServerInfo(session: DriverSession): Promise<ServerInfo>;
  listDatabases(session: DriverSession): Promise<string[]>;
  listSchemas(session: DriverSession, database?: string): Promise<string[]>;
  listObjects(session: DriverSession, path: ObjectPath, type: ObjectType): Promise<ObjectSummary[]>;
  getTableStructure(
    session: DriverSession,
    ref: ObjectPath & { name: string },
  ): Promise<TableStructure>;
  getDDL(session: DriverSession, ref: ObjectRef): Promise<string>;
  /** Tables/views with their columns, for editor autocomplete. One catalog query. */
  listColumns(session: DriverSession, path: ObjectPath): Promise<CompletionTable[]>;

  /** Privileges offered at each level, for the privilege matrix. */
  readonly privileges: PrivilegeCatalog;
  /** Editable definition of a view, routine, trigger, event or sequence. */
  getDefinition(session: DriverSession, ref: ObjectRef): Promise<ObjectDefinition>;
  /** Account attributes (never the password). */
  getUser(session: DriverSession, key: { name: string; host?: string }): Promise<UserDef>;
  listPrivileges(
    session: DriverSession,
    key: { name: string; host?: string },
  ): Promise<PrivilegeGrant[]>;
  /** Extra designer warnings (translation keys) for an ALTER, e.g. SQLite table rebuilds. */
  alterTableWarnings?(diff: TableDiff): string[];
  /** Server monitor; present when `capabilities.processList` or `serverVariables` is set. */
  monitor?: ServerMonitor;
  /** MongoDB operations (`capabilities.kind` 'document'). */
  mongo?: MongoOps;
  /** Redis operations (`capabilities.kind` 'keyValue'). */
  redis?: RedisOps;
}

/** Process list, variables and status counters (server monitor). */
export interface ServerMonitor {
  listProcesses(session: DriverSession): Promise<ProcessInfo[]>;
  /** Statements that end a session, or only its running statement. Throws on a malformed id. */
  buildKill(id: string, opts: { queryOnly: boolean }): string[];
  listVariables(session: DriverSession): Promise<ServerVariable[]>;
  /** Statements that change a variable server-wide. Throws on a malformed name. */
  buildSetVariable(name: string, value: string): string[];
  getStatus(session: DriverSession): Promise<ServerStatus>;
  /** Runs a built statement on engines whose sessions have no SQL `query`. */
  run?(session: DriverSession, statement: string): Promise<void>;
}

export interface MongoOps {
  /** The shell command a find or aggregation amounts to (history, audit log). */
  queryText(q: MongoFind | MongoAggregate): string;
  find(s: DriverSession, q: MongoFind): Promise<MongoDocs>;
  count(
    s: DriverSession,
    q: Pick<MongoFind, 'database' | 'collection' | 'filter'>,
  ): Promise<number>;
  aggregate(s: DriverSession, q: MongoAggregate): Promise<MongoDocs>;
  /** Whether a pipeline writes ($out, $merge). */
  pipelineWrites(pipeline: Record<string, unknown>[]): boolean;
  listIndexes(s: DriverSession, ref: MongoRef): Promise<MongoIndex[]>;
  analyze(s: DriverSession, ref: MongoRef, sample: number): Promise<MongoAnalysis>;
  /** Streams documents as Extended JSON. */
  documents(
    s: DriverSession,
    q: Pick<MongoFind, 'database' | 'collection' | 'filter' | 'sort'>,
  ): AsyncIterable<Record<string, unknown>>;
  insertBatch(
    s: DriverSession,
    ref: MongoRef,
    docs: Record<string, unknown>[],
  ): Promise<{ inserted: number; errors: string[] }>;
  /** The change as shell statements, for the preview. */
  buildChange(change: MongoChange): string[];
  applyChange(s: DriverSession, change: MongoChange): Promise<number>;
}

export interface RedisOps {
  /** The command with passwords replaced, for the history. */
  redact(command: string): string;
  scan(s: DriverSession, q: RedisScan): Promise<RedisScanResult>;
  get(s: DriverSession, q: RedisGet): Promise<RedisKeyValue>;
  buildChange(change: RedisChange): string[];
  applyChange(s: DriverSession, change: RedisChange): Promise<void>;
  /** What a console line would do. Throws on a malformed or unavailable command. */
  inspect(s: DriverSession, line: string): Promise<{ write: boolean; destructive: boolean }>;
  command(s: DriverSession, line: string): Promise<RedisReply>;
}
