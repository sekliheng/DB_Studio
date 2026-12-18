import type { Engine } from '@dbstudio/shared';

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
 * Capabilities — the UI hides features the engine cannot do.
 * ---------------------------------------------------------------------------------------- */

export type ObjectType =
  | 'table'
  | 'view'
  | 'materializedView'
  | 'function'
  | 'procedure'
  | 'trigger'
  | 'event'
  | 'sequence'
  | 'index'
  | 'package'
  | 'synonym'
  | 'user'
  | 'role'
  | 'collection'
  | 'key';

export type MaintenanceAction =
  'analyze' | 'optimize' | 'check' | 'repair' | 'vacuum' | 'vacuumFull' | 'reindex';

export interface DriverCapabilities {
  /** 'sql' engines use the SQL editor/designers; 'document' and 'keyValue' get NoSQL modules. */
  kind: 'sql' | 'document' | 'keyValue';
  databases: boolean;
  schemas: boolean;
  objectTypes: ObjectType[];
  transactions: boolean;
  transactionalDdl: boolean;
  explain: boolean;
  explainAnalyze: boolean;
  cancelQuery: boolean;
  streaming: boolean;
  /** Identifier quote characters, e.g. ['`','`'] or ['"','"'] or ['[',']']. */
  identifierQuote: [string, string];
  /** Placeholder style the driver accepts natively. */
  paramStyle: 'question' | 'dollar' | 'named' | 'colon';
  maintenance: MaintenanceAction[];
  processList: boolean;
  killProcess: boolean;
  serverVariables: boolean;
  userManagement: boolean;
  nativeDumpTool?: 'mysqldump' | 'pg_dump';
}

/* ------------------------------------------------------------------------------------------
 * Metadata
 * ---------------------------------------------------------------------------------------- */

export interface ServerInfo {
  engine: Engine;
  version: string;
  versionNumber?: string;
  uptimeSeconds?: number;
  charset?: string;
  collation?: string;
  currentUser?: string;
  extra?: Record<string, string | number>;
}

/** A location in the catalog. Engines without schemas leave `schema` undefined. */
export interface ObjectPath {
  database?: string;
  schema?: string;
}

export interface ObjectRef extends ObjectPath {
  type: ObjectType;
  name: string;
  /** For indexes and triggers: the table they belong to. */
  parent?: string;
}

export interface ObjectSummary extends ObjectRef {
  comment?: string;
  rowCount?: number;
  sizeBytes?: number;
  engine?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ColumnDef {
  name: string;
  /** Engine-native type name without length, e.g. 'varchar', 'numeric', 'int'. */
  dataType: string;
  length?: number;
  precision?: number;
  scale?: number;
  nullable: boolean;
  defaultValue?: string | null;
  autoIncrement?: boolean;
  unsigned?: boolean;
  zerofill?: boolean;
  charset?: string;
  collation?: string;
  comment?: string;
  generated?: { expression: string; stored: boolean };
  enumValues?: string[];
}

export interface IndexColumn {
  name: string;
  order?: 'asc' | 'desc';
  length?: number;
  expression?: string;
}

export interface IndexDef {
  name: string;
  columns: IndexColumn[];
  unique: boolean;
  primary?: boolean;
  method?: string;
  where?: string;
  comment?: string;
}

export type FkAction = 'NO ACTION' | 'RESTRICT' | 'CASCADE' | 'SET NULL' | 'SET DEFAULT';

export interface ForeignKeyDef {
  name: string;
  columns: string[];
  refSchema?: string;
  refTable: string;
  refColumns: string[];
  onUpdate?: FkAction;
  onDelete?: FkAction;
}

export interface CheckDef {
  name: string;
  expression: string;
}

export interface TriggerDef {
  name: string;
  timing: 'BEFORE' | 'AFTER' | 'INSTEAD OF';
  events: ('INSERT' | 'UPDATE' | 'DELETE' | 'TRUNCATE')[];
  body: string;
}

export interface TableStructure extends ObjectPath {
  name: string;
  columns: ColumnDef[];
  primaryKey?: { name?: string; columns: string[] };
  indexes: IndexDef[];
  foreignKeys: ForeignKeyDef[];
  uniques: IndexDef[];
  checks: CheckDef[];
  triggers: TriggerDef[];
  comment?: string;
  /** Engine-specific table options (engine, charset, row format, tablespace, partitioning…). */
  options: Record<string, string>;
}

/* ------------------------------------------------------------------------------------------
 * Query execution
 * ---------------------------------------------------------------------------------------- */

export interface ResultColumn {
  name: string;
  /** Engine-native type name. */
  dataType: string;
  /** Normalized type family the grid uses to choose a cell editor. */
  family:
    | 'number'
    | 'bigint'
    | 'string'
    | 'boolean'
    | 'date'
    | 'time'
    | 'datetime'
    | 'json'
    | 'binary'
    | 'other';
  nullable?: boolean;
  table?: string;
  schema?: string;
}

/** Cell values crossing the wire: binary is base64-tagged, bigints are strings. */
export type CellValue =
  null | string | number | boolean | { $binary: string } | Record<string, unknown> | unknown[];

export interface QueryOptions {
  /** Hard cap on rows held in memory for non-streaming queries. */
  maxRows?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Client-generated id so `cancel(queryId)` can find it. */
  queryId?: string;
}

export interface QueryResult {
  columns: ResultColumn[];
  rows: CellValue[][];
  affectedRows?: number;
  /** True when rows were cut at maxRows. */
  truncated: boolean;
  durationMs: number;
  /** Notices / warnings the server returned. */
  messages?: string[];
}

/** Streaming query: columns first, then row batches. Memory stays bounded. */
export interface QueryStream {
  columns: Promise<ResultColumn[]>;
  batches(batchSize: number): AsyncIterable<CellValue[][]>;
  /** Resolves when the stream finished; contains timing and affected rows. */
  done: Promise<Omit<QueryResult, 'columns' | 'rows' | 'truncated'>>;
}

/* ------------------------------------------------------------------------------------------
 * Explain
 * ---------------------------------------------------------------------------------------- */

export interface PlanNode {
  id: string;
  operation: string;
  object?: string;
  estimatedRows?: number;
  actualRows?: number;
  estimatedCost?: number;
  actualTimeMs?: number;
  /** Anything the engine reported that does not fit the normalized fields. */
  details: Record<string, string | number | boolean>;
  children: PlanNode[];
}

export interface ExplainResult {
  root: PlanNode;
  /** The raw plan text/JSON as the engine produced it. */
  raw: string;
}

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
  stream(sql: string, params?: unknown[], opts?: QueryOptions): QueryStream;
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

export interface DatabaseDriver extends DdlGenerator {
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
}
