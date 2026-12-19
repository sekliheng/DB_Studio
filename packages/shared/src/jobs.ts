import { modelSyncSpecSchema } from './model.js';
import { generateSpecSchema } from './generate.js';
import { mongoExportSpecSchema, mongoImportSpecSchema } from './nosql.js';
import { z } from 'zod';
import type { ItemSharing } from './collab.js';
import type { ApiError } from './errors.js';
import { columnDefSchema } from './design.js';
import { filterNodeSchema, sortSchema } from './data.js';
import {
  backupSpecSchema,
  dataSyncSpecSchema,
  jobEndpointSchema,
  restoreSpecSchema,
  structureSyncSpecSchema,
  type DataSyncResult,
} from './sync.js';

/* ------------------------------------------------------------------------------------------
 * Background jobs: export, import and data transfer. Jobs run on the server, report progress
 * over the WebSocket (`job.update`) and keep a capped log. Uploaded and generated files live in
 * the server's file store and are referenced by id.
 * ---------------------------------------------------------------------------------------- */

const name = z.string().min(1).max(256);
const optName = z.string().max(256).optional();
const id = z.uuid();

/** A run of a saved automation (started by the scheduler or Run now). */
export const automationRunSpecSchema = z.object({ automationId: z.uuid() });
export type AutomationRunSpec = z.infer<typeof automationRunSpecSchema>;

export const JOB_KINDS = [
  'export',
  'import',
  'transfer',
  'structureSync',
  'dataSync',
  'backup',
  'restore',
  'modelSync',
  'generate',
  'automation',
  'mongoExport',
  'mongoImport',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const isJobFinished = (s: JobStatus) => s !== 'queued' && s !== 'running';

/* ---------------------------------------- files ---------------------------------------- */

export interface StoredFile {
  id: string;
  name: string;
  size: number;
  createdAt: string;
  expiresAt: string;
}

/** Largest upload accepted by `PUT /api/files`. */
export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

/* ---------------------------------------- export ---------------------------------------- */

export const EXPORT_FORMATS = [
  'csv',
  'tsv',
  'xlsx',
  'json',
  'jsonl',
  'xml',
  'sql',
  'markdown',
  'html',
] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const exportOptionsSchema = z.object({
  /** CSV: field separator (TSV always uses a tab). */
  delimiter: z.string().min(1).max(4).default(','),
  quote: z.string().max(1).default('"'),
  header: z.boolean().default(true),
  /** How NULL is written in text formats. */
  nullText: z.string().max(32).default(''),
  lineEnding: z.enum(['lf', 'crlf']).default('lf'),
  /** Start text files with a UTF-8 byte order mark (helps Excel). */
  bom: z.boolean().default(false),
  jsonPretty: z.boolean().default(false),
  xmlRoot: z.string().min(1).max(64).default('rows'),
  xmlRow: z.string().min(1).max(64).default('row'),
  /** SQL: add CREATE TABLE before the INSERTs (table sources only). */
  sqlCreate: z.boolean().default(false),
  sqlRowsPerInsert: z.number().int().min(1).max(1000).default(100),
});
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

export const exportTableSchema = z.object({
  schema: optName,
  name,
  /** Columns to export, in order; all when omitted. */
  columns: z.array(name).max(4096).optional(),
  filter: filterNodeSchema.optional(),
  where: z.string().max(10_000).optional(),
  sort: z.array(sortSchema).max(32).optional(),
});

export const exportSpecSchema = z.object({
  connectionId: id,
  database: optName,
  schema: optName,
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('tables'), tables: z.array(exportTableSchema).min(1).max(1000) }),
    z.object({
      kind: z.literal('query'),
      sql: z.string().min(1).max(1_000_000),
      /** Name used for the file, sheet and the INSERT target. */
      name: z.string().min(1).max(128).default('query'),
    }),
  ]),
  format: z.enum(EXPORT_FORMATS),
  options: exportOptionsSchema.default(exportOptionsSchema.parse({})),
  /** File name without extension; defaults to the table or query name. */
  fileName: z.string().min(1).max(200).optional(),
});
export type ExportSpec = z.infer<typeof exportSpecSchema>;
export type ExportSpecInput = z.input<typeof exportSpecSchema>;

/* ---------------------------------------- import ---------------------------------------- */

export const IMPORT_FORMATS = ['csv', 'tsv', 'fixed', 'xlsx', 'json', 'xml', 'sql'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

export const ENCODINGS = [
  'utf-8',
  'utf-16le',
  'utf-16be',
  'latin1',
  'windows-1252',
  'iso-8859-15',
  'shift_jis',
  'gb18030',
  'big5',
  'euc-kr',
] as const;

export const importFormatOptionsSchema = z.object({
  encoding: z.enum(ENCODINGS).default('utf-8'),
  delimiter: z.string().min(1).max(4).default(','),
  quote: z.string().max(1).default('"'),
  /** 1-based row holding the field names; 0 = no header (fields are named col1, col2…). */
  headerRow: z.number().int().min(0).max(1000).default(1),
  /** 1-based first data row; defaults to the row after the header. */
  firstDataRow: z.number().int().min(1).max(1_000_000).optional(),
  /** Fixed-width text: field positions (1-based start). */
  fixedFields: z
    .array(z.object({ name, start: z.number().int().min(1), length: z.number().int().min(1) }))
    .max(1000)
    .optional(),
  /** Excel: sheet name; the first sheet when omitted. */
  sheet: z.string().max(256).optional(),
  /** JSON: dotted path to the array of records, e.g. `data.items`; the top level when empty. */
  jsonPath: z.string().max(256).optional(),
  /** XML: element name of one record; the first repeated child of the root when empty. */
  xmlRow: z.string().max(128).optional(),
  trim: z.boolean().default(true),
  emptyAsNull: z.boolean().default(true),
  /** How ambiguous dates like 03/04/2025 are read. */
  dateOrder: z.enum(['YMD', 'DMY', 'MDY']).default('YMD'),
  decimalComma: z.boolean().default(false),
});
export type ImportFormatOptions = z.infer<typeof importFormatOptionsSchema>;

export const importInspectSchema = z.object({
  fileId: id,
  /** Target connection: fields then carry a suggested native column type for a new table. */
  connectionId: id.optional(),
  format: z.enum(IMPORT_FORMATS),
  options: importFormatOptionsSchema.default(importFormatOptionsSchema.parse({})),
});
export type ImportInspectInput = z.input<typeof importInspectSchema>;

/** Engine-neutral type a detected column suggests (see drivers `GenericKind`). */
export const DETECTED_TYPES = [
  'bool',
  'int64',
  'decimal',
  'float64',
  'date',
  'datetime',
  'varchar',
  'text',
] as const;
export type DetectedType = (typeof DETECTED_TYPES)[number];

export interface ImportField {
  name: string;
  detected: DetectedType;
  /** Longest value seen, for varchar lengths. */
  maxLength: number;
  /** Most digits after the decimal point seen, for decimal scales. */
  maxScale: number;
  nullable: boolean;
  /** Native type for a new table on the chosen connection. */
  suggested?: { dataType: string; length?: number; precision?: number; scale?: number };
}

export interface ImportInspectResult {
  fields: ImportField[];
  /** The first rows as text, for the preview step. */
  rows: (string | null)[][];
  /** Excel sheet names. */
  sheets?: string[];
  /** Rows read while sampling, and whether the file has more. */
  sampled: number;
  more: boolean;
}

export const IMPORT_MODES = ['append', 'update', 'upsert', 'delete', 'copy'] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];

export const importSpecSchema = z.object({
  connectionId: id,
  fileId: id,
  fileName: z.string().max(256).optional(),
  format: z.enum(IMPORT_FORMATS),
  options: importFormatOptionsSchema.default(importFormatOptionsSchema.parse({})),
  target: z.object({
    database: optName,
    schema: optName,
    table: name,
    /** Create the table with these columns first (new table). */
    create: z
      .object({
        columns: z.array(columnDefSchema).min(1).max(4096),
        primaryKey: z.array(name).max(64).optional(),
      })
      .optional(),
  }),
  /** Source field → target column; unmapped fields are skipped. Not used for SQL files. */
  mapping: z
    .array(z.object({ source: name, target: name }))
    .max(4096)
    .default([]),
  /**
   * append: insert; update: update rows matching `key`; upsert: update, else insert;
   * delete: delete rows matching `key`; copy: delete every row first, then insert.
   */
  mode: z.enum(IMPORT_MODES).default('append'),
  key: z.array(name).max(64).default([]),
  batchSize: z.number().int().min(1).max(10_000).default(500),
  continueOnError: z.boolean().default(false),
  /** Stop after this many failed rows even when continuing on errors. */
  maxErrors: z.number().int().min(1).max(100_000).default(1000),
});
export type ImportSpec = z.infer<typeof importSpecSchema>;
export type ImportSpecInput = z.input<typeof importSpecSchema>;

/* ---------------------------------------- transfer ---------------------------------------- */

const endpointSchema = jobEndpointSchema;

export const transferSpecSchema = z.object({
  source: endpointSchema,
  target: endpointSchema,
  tables: z
    .array(z.object({ name, targetName: optName }))
    .min(1)
    .max(5000),
  options: z
    .object({
      createTables: z.boolean().default(true),
      /** Drop each target table first (destructive). */
      dropTarget: z.boolean().default(false),
      /** Delete the target's rows before copying (destructive). */
      emptyTarget: z.boolean().default(false),
      copyData: z.boolean().default(true),
      indexes: z.boolean().default(true),
      foreignKeys: z.boolean().default(true),
      batchSize: z.number().int().min(1).max(10_000).default(1000),
      continueOnError: z.boolean().default(false),
    })
    .default({
      createTables: true,
      dropTarget: false,
      emptyTarget: false,
      copyData: true,
      indexes: true,
      foreignKeys: true,
      batchSize: 1000,
      continueOnError: false,
    }),
  /** Source type name (lower case, no size) → target type name; overrides the default mapping. */
  typeMap: z.record(z.string().max(128), z.string().min(1).max(128)).default({}),
});
export type TransferSpec = z.infer<typeof transferSpecSchema>;
export type TransferSpecInput = z.input<typeof transferSpecSchema>;

export const typeMapQuerySchema = z.object({
  source: endpointSchema,
  target: endpointSchema,
  tables: z.array(name).min(1).max(5000),
});

export interface TypeMapResult {
  /** Every source type in the chosen tables → its default target type. */
  defaults: Record<string, string>;
  /** Type names the target engine offers, for the picker. */
  targetTypes: string[];
}

/* ---------------------------------------- jobs ---------------------------------------- */

export const jobSpecSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('export'), spec: exportSpecSchema }),
  z.object({ kind: z.literal('import'), spec: importSpecSchema }),
  z.object({ kind: z.literal('transfer'), spec: transferSpecSchema }),
  z.object({ kind: z.literal('structureSync'), spec: structureSyncSpecSchema }),
  z.object({ kind: z.literal('dataSync'), spec: dataSyncSpecSchema }),
  z.object({ kind: z.literal('backup'), spec: backupSpecSchema }),
  z.object({ kind: z.literal('restore'), spec: restoreSpecSchema }),
  z.object({ kind: z.literal('modelSync'), spec: modelSyncSpecSchema }),
  z.object({ kind: z.literal('generate'), spec: generateSpecSchema }),
  z.object({ kind: z.literal('automation'), spec: automationRunSpecSchema }),
  z.object({ kind: z.literal('mongoExport'), spec: mongoExportSpecSchema }),
  z.object({ kind: z.literal('mongoImport'), spec: mongoImportSpecSchema }),
]);
export type JobSpec = z.infer<typeof jobSpecSchema>;

export const startJobSchema = z.intersection(
  jobSpecSchema,
  z.object({
    /** Required for production targets and destructive options. */
    confirm: z.boolean().default(false),
    title: z.string().max(200).optional(),
  }),
);
export type StartJobInput = z.input<typeof startJobSchema>;

/** What a job will do to the target, shown before it runs (SQL Preview step). */
export interface JobPreview {
  /** DDL and the first data statements, in run order. */
  statements: string[];
  /** Human-readable notes (type changes, skipped objects, rows that will be deleted…). */
  warnings: string[];
  /** Why the run needs `confirm: true`; empty when it does not. */
  confirm: ('production' | 'destructive')[];
}

export interface JobItem {
  name: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  rows: number;
  total?: number;
  failed?: number;
  error?: string;
}

export interface JobLogEntry {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  /** Failing statement or source row, for error logs. */
  detail?: string;
}

export interface JobSummary {
  id: string;
  kind: JobKind;
  title: string;
  status: JobStatus;
  /** Rows processed / total when known. */
  done: number;
  total?: number;
  failed: number;
  items: JobItem[];
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: ApiError['error'];
  /** Export output, ready to download. */
  file?: StoredFile;
  /** Saved profile this job was started from. */
  profileId?: string;
  /** Kind-specific outcome: data sync counts and samples, the backup created. */
  result?: JobResult;
}

export interface JobResult {
  dataSync?: DataSyncResult;
  backupId?: string;
}

export interface JobDetail extends JobSummary {
  spec: JobSpec;
  log: JobLogEntry[];
}

/* ---------------------------------------- profiles ---------------------------------------- */

export const saveProfileSchema = z.intersection(
  jobSpecSchema,
  z.object({ name: z.string().min(1).max(200) }),
);
export type SaveProfileInput = z.input<typeof saveProfileSchema>;

export interface JobProfile extends ItemSharing {
  id: string;
  kind: JobKind;
  name: string;
  spec: JobSpec['spec'];
  createdAt: string;
  updatedAt: string;
}
