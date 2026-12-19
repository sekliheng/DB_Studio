import { z } from 'zod';
import type { ObjectPath, ObjectRef, TableStructure } from './db.js';

/* ------------------------------------------------------------------------------------------
 * Designers: object definitions the UI edits, and the "design actions" the server turns into
 * DDL through the driver (SQL Preview first, then execute).
 * ---------------------------------------------------------------------------------------- */

export interface ViewDef extends ObjectPath {
  name: string;
  /** The SELECT statement. */
  definition: string;
  materialized?: boolean;
  checkOption?: 'NONE' | 'LOCAL' | 'CASCADED';
  /** MySQL */
  algorithm?: 'UNDEFINED' | 'MERGE' | 'TEMPTABLE';
  security?: 'DEFINER' | 'INVOKER';
  comment?: string;
}

export interface RoutineParam {
  mode?: 'IN' | 'OUT' | 'INOUT' | 'VARIADIC';
  name: string;
  dataType: string;
  defaultValue?: string;
}

export interface RoutineDef extends ObjectPath {
  kind: 'function' | 'procedure';
  name: string;
  params: RoutineParam[];
  /** Functions: return type, e.g. "integer", "TABLE (id int)", "trigger". */
  returns?: string;
  /** PostgreSQL language (plpgsql, sql, …). MySQL routines are always SQL. */
  language?: string;
  body: string;
  deterministic?: boolean;
  volatility?: 'VOLATILE' | 'STABLE' | 'IMMUTABLE';
  security?: 'DEFINER' | 'INVOKER';
  /** MySQL characteristic. */
  dataAccess?: 'CONTAINS SQL' | 'NO SQL' | 'READS SQL DATA' | 'MODIFIES SQL DATA';
  comment?: string;
}

export interface TriggerDesign extends ObjectPath {
  name: string;
  table: string;
  timing: 'BEFORE' | 'AFTER' | 'INSTEAD OF';
  events: ('INSERT' | 'UPDATE' | 'DELETE' | 'TRUNCATE')[];
  /** PostgreSQL `UPDATE OF col, …`. */
  updateColumns?: string[];
  forEach: 'ROW' | 'STATEMENT';
  /** PostgreSQL WHEN condition. */
  when?: string;
  /**
   * MySQL: the trigger statement (BEGIN … END). PostgreSQL: the body of the trigger function,
   * which the designer creates or replaces as `functionName`.
   */
  body: string;
  functionName?: string;
  /** PostgreSQL language of the trigger function. */
  language?: string;
}

export interface EventDef extends ObjectPath {
  name: string;
  schedule:
    | { kind: 'at'; at: string }
    | {
        kind: 'every';
        every: number;
        unit: 'SECOND' | 'MINUTE' | 'HOUR' | 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';
        starts?: string;
        ends?: string;
      };
  /** ON COMPLETION PRESERVE */
  preserve: boolean;
  enabled: boolean;
  body: string;
  comment?: string;
}

export interface SequenceDef extends ObjectPath {
  name: string;
  dataType?: string;
  start?: string;
  increment?: string;
  minValue?: string;
  maxValue?: string;
  cache?: string;
  cycle?: boolean;
  /** PostgreSQL OWNED BY table.column */
  ownedBy?: string;
  comment?: string;
}

/** A database account. PostgreSQL roles and MySQL `user@host` accounts share this shape. */
export interface UserDef {
  name: string;
  /** MySQL host part (default %). */
  host?: string;
  /** Write-only: set to change the password; never returned by the server. */
  password?: string;
  // PostgreSQL role attributes
  login?: boolean;
  superuser?: boolean;
  createDb?: boolean;
  createRole?: boolean;
  inherit?: boolean;
  replication?: boolean;
  bypassRls?: boolean;
  connectionLimit?: number;
  validUntil?: string;
  memberOf?: string[];
  // MySQL account options
  locked?: boolean;
  passwordExpired?: boolean;
  maxQueriesPerHour?: number;
  maxUpdatesPerHour?: number;
  maxConnectionsPerHour?: number;
  maxUserConnections?: number;
  // SQL Server logins (locked = disabled, memberOf = server roles)
  defaultDatabase?: string;
  /** The login's user and roles in each database it can open. */
  databaseUsers?: { database: string; user?: string; roles: string[] }[];
  // Oracle users
  defaultTablespace?: string;
  /** Quota on the default tablespace: 100M, UNLIMITED. */
  quota?: string;
  profile?: string;
}

export type PrivilegeLevel =
  'server' | 'database' | 'schema' | 'table' | 'column' | 'routine' | 'sequence';

export interface PrivilegeGrant {
  level: PrivilegeLevel;
  database?: string;
  schema?: string;
  /** Table, sequence or routine name. */
  object?: string;
  /** Routine grants: which kind, and the PostgreSQL argument types (`integer, text`). */
  routineKind?: 'function' | 'procedure';
  signature?: string;
  column?: string;
  privilege: string;
  grantOption: boolean;
}

/** Privileges an engine offers at each level, for the privilege matrix. */
export type PrivilegeCatalog = Partial<Record<PrivilegeLevel, string[]>>;

export type ObjectDefinition =
  | { type: 'view' | 'materializedView'; view: ViewDef }
  | { type: 'function' | 'procedure'; routine: RoutineDef }
  | { type: 'trigger'; trigger: TriggerDesign }
  | { type: 'event'; event: EventDef }
  | { type: 'sequence'; sequence: SequenceDef };

/* ---------- zod schemas ---------- */

const str = z.string().max(256);
const text = z.string().max(1_000_000);
const opt = <T extends z.ZodTypeAny>(s: T) => s.optional();

const pathShape = { database: opt(str), schema: opt(str) };

export const columnDefSchema = z.object({
  name: str.min(1),
  dataType: str.min(1),
  length: opt(z.number().int()),
  precision: opt(z.number().int()),
  scale: opt(z.number().int()),
  nullable: z.boolean(),
  defaultValue: z.string().max(10_000).nullable().optional(),
  autoIncrement: opt(z.boolean()),
  unsigned: opt(z.boolean()),
  zerofill: opt(z.boolean()),
  charset: opt(str),
  collation: opt(str),
  comment: opt(z.string().max(10_000)),
  generated: opt(z.object({ expression: z.string().max(10_000), stored: z.boolean() })),
  identity: opt(z.enum(['always', 'byDefault'])),
  onUpdate: opt(str),
  enumValues: opt(z.array(z.string().max(1000)).max(1000)),
});

const indexSchema = z.object({
  name: str.min(1),
  columns: z
    .array(
      z.object({
        name: str,
        order: opt(z.enum(['asc', 'desc'])),
        length: opt(z.number().int()),
        expression: opt(z.string().max(10_000)),
      }),
    )
    .min(1)
    .max(64),
  unique: z.boolean(),
  primary: opt(z.boolean()),
  method: opt(str),
  where: opt(z.string().max(10_000)),
  comment: opt(z.string().max(10_000)),
});

const fkAction = z.enum(['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT']);

export const tableStructureSchema: z.ZodType<TableStructure> = z.object({
  ...pathShape,
  name: str.min(1),
  columns: z.array(columnDefSchema).max(4096),
  primaryKey: opt(z.object({ name: opt(str), columns: z.array(str).max(64) })),
  indexes: z.array(indexSchema).max(1000),
  foreignKeys: z
    .array(
      z.object({
        name: str.min(1),
        columns: z.array(str).min(1).max(64),
        refSchema: opt(str),
        refTable: str.min(1),
        refColumns: z.array(str).min(1).max(64),
        onUpdate: opt(fkAction),
        onDelete: opt(fkAction),
      }),
    )
    .max(1000),
  uniques: z.array(indexSchema).max(1000),
  checks: z.array(z.object({ name: str.min(1), expression: z.string().max(10_000) })).max(1000),
  triggers: z
    .array(
      z.object({
        name: str.min(1),
        timing: z.enum(['BEFORE', 'AFTER', 'INSTEAD OF']),
        events: z.array(z.enum(['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])),
        body: text,
      }),
    )
    .max(1000),
  comment: opt(z.string().max(10_000)),
  options: z.record(z.string(), z.string().max(10_000)),
}) as z.ZodType<TableStructure>;

export const viewDefSchema: z.ZodType<ViewDef> = z.object({
  ...pathShape,
  name: str.min(1),
  definition: text.min(1),
  materialized: opt(z.boolean()),
  checkOption: opt(z.enum(['NONE', 'LOCAL', 'CASCADED'])),
  algorithm: opt(z.enum(['UNDEFINED', 'MERGE', 'TEMPTABLE'])),
  security: opt(z.enum(['DEFINER', 'INVOKER'])),
  comment: opt(z.string().max(10_000)),
});

export const routineDefSchema: z.ZodType<RoutineDef> = z.object({
  ...pathShape,
  kind: z.enum(['function', 'procedure']),
  name: str.min(1),
  params: z
    .array(
      z.object({
        mode: opt(z.enum(['IN', 'OUT', 'INOUT', 'VARIADIC'])),
        name: str,
        dataType: str.min(1),
        defaultValue: opt(z.string().max(10_000)),
      }),
    )
    .max(200),
  returns: opt(z.string().max(10_000)),
  language: opt(str),
  body: text,
  deterministic: opt(z.boolean()),
  volatility: opt(z.enum(['VOLATILE', 'STABLE', 'IMMUTABLE'])),
  security: opt(z.enum(['DEFINER', 'INVOKER'])),
  dataAccess: opt(z.enum(['CONTAINS SQL', 'NO SQL', 'READS SQL DATA', 'MODIFIES SQL DATA'])),
  comment: opt(z.string().max(10_000)),
});

export const triggerDesignSchema: z.ZodType<TriggerDesign> = z.object({
  ...pathShape,
  name: str.min(1),
  table: str.min(1),
  timing: z.enum(['BEFORE', 'AFTER', 'INSTEAD OF']),
  events: z.array(z.enum(['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])).min(1),
  updateColumns: opt(z.array(str).max(1000)),
  forEach: z.enum(['ROW', 'STATEMENT']),
  when: opt(z.string().max(10_000)),
  body: text.min(1),
  functionName: opt(str),
  language: opt(str),
});

export const eventDefSchema: z.ZodType<EventDef> = z.object({
  ...pathShape,
  name: str.min(1),
  schedule: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('at'), at: str.min(1) }),
    z.object({
      kind: z.literal('every'),
      every: z.number().int().min(1),
      unit: z.enum(['SECOND', 'MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR']),
      starts: opt(str),
      ends: opt(str),
    }),
  ]),
  preserve: z.boolean(),
  enabled: z.boolean(),
  body: text.min(1),
  comment: opt(z.string().max(10_000)),
});

export const sequenceDefSchema: z.ZodType<SequenceDef> = z.object({
  ...pathShape,
  name: str.min(1),
  dataType: opt(str),
  start: opt(str),
  increment: opt(str),
  minValue: opt(str),
  maxValue: opt(str),
  cache: opt(str),
  cycle: opt(z.boolean()),
  ownedBy: opt(str),
  comment: opt(z.string().max(10_000)),
});

const databaseUsersSchema = z
  .array(z.object({ database: str.min(1), user: opt(str), roles: z.array(str).max(1000) }))
  .max(1000);

export const userDefSchema: z.ZodType<UserDef> = z.object({
  name: str.min(1),
  host: opt(str),
  password: opt(z.string().max(1000)),
  login: opt(z.boolean()),
  superuser: opt(z.boolean()),
  createDb: opt(z.boolean()),
  createRole: opt(z.boolean()),
  inherit: opt(z.boolean()),
  replication: opt(z.boolean()),
  bypassRls: opt(z.boolean()),
  connectionLimit: opt(z.number().int().min(-1)),
  validUntil: opt(str),
  memberOf: opt(z.array(str).max(1000)),
  locked: opt(z.boolean()),
  passwordExpired: opt(z.boolean()),
  maxQueriesPerHour: opt(z.number().int().min(0)),
  maxUpdatesPerHour: opt(z.number().int().min(0)),
  maxConnectionsPerHour: opt(z.number().int().min(0)),
  maxUserConnections: opt(z.number().int().min(0)),
  defaultDatabase: opt(str),
  databaseUsers: opt(databaseUsersSchema),
  defaultTablespace: opt(str),
  quota: opt(z.string().max(20)),
  profile: opt(str),
});

export const privilegeGrantSchema: z.ZodType<PrivilegeGrant> = z.object({
  level: z.enum(['server', 'database', 'schema', 'table', 'column', 'routine', 'sequence']),
  database: opt(str),
  schema: opt(str),
  object: opt(z.string().max(2000)),
  routineKind: opt(z.enum(['function', 'procedure'])),
  signature: opt(z.string().max(2000)),
  column: opt(str),
  privilege: str.min(1),
  grantOption: z.boolean(),
});

const objectRefSchema: z.ZodType<ObjectRef> = z.object({
  ...pathShape,
  type: z.enum([
    'table',
    'view',
    'materializedView',
    'function',
    'procedure',
    'trigger',
    'event',
    'sequence',
    'index',
    'package',
    'synonym',
    'user',
    'role',
    'collection',
    'key',
  ]),
  name: str.min(1),
  parent: opt(str),
  signature: opt(z.string().max(2000)),
});

const userKey = z.object({ name: str.min(1), host: opt(str) });

export const designActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('createTable'), table: tableStructureSchema }),
  z.object({
    kind: z.literal('alterTable'),
    before: tableStructureSchema,
    after: tableStructureSchema,
    /** Old column name -> new name. */
    renamedColumns: opt(z.record(z.string(), str)),
  }),
  /** `replace`: the object being edited (dropped or replaced first when the engine needs it). */
  z.object({ kind: z.literal('saveView'), view: viewDefSchema, replace: opt(objectRefSchema) }),
  z.object({
    kind: z.literal('saveRoutine'),
    routine: routineDefSchema,
    replace: opt(objectRefSchema),
  }),
  z.object({
    kind: z.literal('saveTrigger'),
    trigger: triggerDesignSchema,
    replace: opt(objectRefSchema),
  }),
  z.object({ kind: z.literal('saveEvent'), event: eventDefSchema, replace: opt(objectRefSchema) }),
  z.object({
    kind: z.literal('saveSequence'),
    sequence: sequenceDefSchema,
    before: opt(sequenceDefSchema),
  }),
  z.object({
    kind: z.literal('createIndex'),
    table: z.object({ ...pathShape, name: str.min(1) }),
    index: indexSchema,
  }),
  z.object({ kind: z.literal('drop'), ref: objectRefSchema, cascade: opt(z.boolean()) }),
  z.object({ kind: z.literal('rename'), ref: objectRefSchema, newName: str.min(1) }),
  z.object({ kind: z.literal('truncate'), ref: objectRefSchema }),
  z.object({ kind: z.literal('saveUser'), user: userDefSchema, before: opt(userDefSchema) }),
  z.object({
    kind: z.literal('privileges'),
    user: userKey.extend({ databaseUsers: opt(databaseUsersSchema) }),
    before: z.array(privilegeGrantSchema).max(100_000),
    after: z.array(privilegeGrantSchema).max(100_000),
  }),
]);
export type DesignAction = z.infer<typeof designActionSchema>;

export const designRequestSchema = z.object({
  action: designActionSchema,
  database: opt(str),
  /** true: run (needs confirmation for destructive changes or production). */
  execute: z.boolean().default(false),
  confirmed: z.boolean().default(false),
});
export type DesignRequest = z.input<typeof designRequestSchema>;

export interface DesignResult {
  statements: string[];
  /** Changes that lose data or objects (drop, truncate, dropped columns…). */
  destructive: boolean;
  /** Notes about the plan (e.g. PostgreSQL cannot reorder columns). */
  warnings: string[];
  /** Set after executing. */
  executed?: number;
  durationMs?: number;
}
