import { z } from 'zod';
import type { CellValue } from './db.js';

/* ------------------------------------------------------------------------------------------
 * Structure sync, data sync, backup and restore (Phase 7). Comparing structures is a request;
 * applying a sync, comparing data, backing up and restoring run as background jobs.
 * ---------------------------------------------------------------------------------------- */

const name = z.string().min(1).max(256);
const optName = z.string().max(256).optional();
const id = z.uuid();

/** A connection plus the database and schema a job reads or writes. */
export const jobEndpointSchema = z.object({ connectionId: id, database: optName, schema: optName });
export type JobEndpoint = z.infer<typeof jobEndpointSchema>;

/* ------------------------------------- structure sync ------------------------------------- */

export const SYNC_OBJECT_TYPES = [
  'table',
  'view',
  'materializedView',
  'function',
  'procedure',
  'trigger',
  'event',
  'sequence',
] as const;
export type SyncObjectType = (typeof SYNC_OBJECT_TYPES)[number];

/** How sync, backups and restores name an object: overloaded routines add their argument types. */
export const syncObjectName = (o: { name: string; signature?: string }) =>
  o.signature !== undefined ? `${o.name}(${o.signature})` : o.name;

export const syncObjectRefSchema = z.object({ type: z.enum(SYNC_OBJECT_TYPES), name });
export type SyncObjectRef = z.infer<typeof syncObjectRefSchema>;

/**
 * sourceOnly: created on the target; targetOnly: dropped from the target; different: altered or
 * replaced; identical: nothing to do.
 */
export type SchemaDiffStatus = 'sourceOnly' | 'targetOnly' | 'different' | 'identical';

export interface SchemaDiffItem {
  type: SyncObjectType;
  name: string;
  status: SchemaDiffStatus;
  /** Only when the object was compared by its DDL; otherwise fetch it with `objectDdlSchema`. */
  sourceDdl?: string;
  targetDdl?: string;
}

/** One object's DDL for the compare view (`POST /api/sync/structure/ddl`). */
export const objectDdlSchema = z.object({
  endpoint: jobEndpointSchema,
  type: z.enum(SYNC_OBJECT_TYPES),
  name,
});
export type ObjectDdlInput = z.input<typeof objectDdlSchema>;

export const structureCompareSchema = z.object({
  source: jobEndpointSchema,
  target: jobEndpointSchema,
  /** Object types to compare; every type both engines support when omitted. */
  types: z.array(z.enum(SYNC_OBJECT_TYPES)).max(SYNC_OBJECT_TYPES.length).optional(),
});
export type StructureCompareInput = z.input<typeof structureCompareSchema>;

export interface StructureCompareResult {
  items: SchemaDiffItem[];
  warnings: string[];
}

export const structureSyncSpecSchema = z.object({
  source: jobEndpointSchema,
  target: jobEndpointSchema,
  /** The differences to deploy; identical items are ignored. */
  items: z.array(syncObjectRefSchema).min(1).max(10_000),
  continueOnError: z.boolean().default(false),
});
export type StructureSyncSpec = z.infer<typeof structureSyncSpecSchema>;
export type StructureSyncSpecInput = z.input<typeof structureSyncSpecSchema>;

/* --------------------------------------- data sync --------------------------------------- */

export const dataSyncSpecSchema = z.object({
  source: jobEndpointSchema,
  target: jobEndpointSchema,
  tables: z
    .array(
      z.object({
        name,
        targetName: optName,
        insert: z.boolean().default(true),
        update: z.boolean().default(true),
        delete: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(5000),
  /** false: compare and write the sync script only; true: also run it on the target. */
  apply: z.boolean().default(false),
  batchSize: z.number().int().min(1).max(1000).default(500),
  continueOnError: z.boolean().default(false),
});
export type DataSyncSpec = z.infer<typeof dataSyncSpecSchema>;
export type DataSyncSpecInput = z.input<typeof dataSyncSpecSchema>;

/** One differing row, for the row-level view (a capped sample per table). */
export interface DataDiffSample {
  op: 'insert' | 'update' | 'delete';
  /** Primary key values. */
  key: Record<string, CellValue>;
  /** insert: the source row. */
  row?: Record<string, CellValue>;
  /** update: changed columns as [source, target]. */
  changes?: Record<string, [CellValue, CellValue]>;
}

export interface DataSyncTableResult {
  name: string;
  targetName: string;
  inserts: number;
  updates: number;
  deletes: number;
  identical: number;
  /** Why the table was not compared (no primary key, missing on the target…). */
  skipped?: string;
  samples: DataDiffSample[];
}

export interface DataSyncResult {
  applied: boolean;
  tables: DataSyncTableResult[];
}

/** Differing rows kept per table for display. */
export const DATA_SYNC_SAMPLE_LIMIT = 100;

/* ------------------------------------- backup & restore ------------------------------------- */

export const backupSpecSchema = z.object({
  connectionId: id,
  database: optName,
  schema: optName,
  /** Objects to back up; every supported object when omitted. */
  objects: z.array(syncObjectRefSchema).max(10_000).optional(),
  includeData: z.boolean().default(true),
  name: z.string().min(1).max(200).optional(),
  batchRows: z.number().int().min(1).max(1000).default(100),
});
export type BackupSpec = z.infer<typeof backupSpecSchema>;
export type BackupSpecInput = z.input<typeof backupSpecSchema>;

export const restoreSpecSchema = z.object({
  backupId: id,
  target: jobEndpointSchema,
  /** Objects to restore; everything in the backup when omitted. */
  objects: z.array(syncObjectRefSchema).max(10_000).optional(),
  includeData: z.boolean().default(true),
  /** Drop each restored object first (destructive). */
  dropExisting: z.boolean().default(false),
  continueOnError: z.boolean().default(false),
});
export type RestoreSpec = z.infer<typeof restoreSpecSchema>;
export type RestoreSpecInput = z.input<typeof restoreSpecSchema>;

export interface BackupObject extends SyncObjectRef {
  /** The object's own name when `name` adds a routine signature. */
  objectName?: string;
  /** Triggers: their table. */
  parent?: string;
  /** Overloaded routines: argument types. */
  signature?: string;
  /** Rows written, for tables with data. */
  rows?: number;
}

export interface BackupInfo {
  id: string;
  name: string;
  connectionId?: string;
  connectionName: string;
  engine: string;
  database?: string;
  schema?: string;
  objects: BackupObject[];
  includeData: boolean;
  size: number;
  createdAt: string;
  fileId: string;
}
