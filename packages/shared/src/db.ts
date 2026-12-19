import type { UserDef } from './design.js';
import type { Engine } from './engines.js';

/**
 * Database metadata and result types. Produced by the drivers on the server and consumed by the
 * web app, so they live here (the web app never imports the drivers package).
 */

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
  /**
   * True when a session can only see one database (PostgreSQL): the pool then opens one
   * metadata session per database instead of switching with USE.
   */
  databaseScopedSessions: boolean;
  /** Object types listed at server level rather than inside a database/schema. */
  serverObjectTypes: ObjectType[];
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
  /** Cancel only a session's running statement (MySQL KILL QUERY, pg_cancel_backend). */
  killQuery: boolean;
  serverVariables: boolean;
  /** Server variables can be changed (SET GLOBAL, ALTER SYSTEM, sp_configure). */
  editVariables: boolean;
  /** Status counters for the monitor's live charts. */
  serverStatus: boolean;
  userManagement: boolean;
  /** Account fields the user designer shows for this engine. */
  userFields: (keyof UserDef)[];
  /** Can ALTER TABLE move a column (MySQL FIRST/AFTER)? */
  columnReorder: boolean;
  /** FULL OUTER JOIN (not MySQL/MariaDB): the query builder hides it otherwise. */
  fullJoin: boolean;
  /** Column types offered by the table designer. */
  dataTypes: string[];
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
  /** Overloaded routines (PostgreSQL): argument types, e.g. "integer, text". */
  signature?: string;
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
  /** PostgreSQL / SQL Server / Oracle identity columns. */
  identity?: 'always' | 'byDefault';
  /** MySQL `ON UPDATE CURRENT_TIMESTAMP`. */
  onUpdate?: string;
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
 * Autocomplete metadata
 * ---------------------------------------------------------------------------------------- */

export interface CompletionTable {
  schema?: string;
  name: string;
  kind: 'table' | 'view';
  columns: { name: string; dataType: string }[];
}
