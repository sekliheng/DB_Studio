import { z } from 'zod';
import type { ItemSharing } from './collab.js';
import type { JobSummary } from './jobs.js';
import type { ApiError } from './errors.js';
import type { CellValue, ResultColumn } from './db.js';

/* ------------------------------------------------------------------------------------------
 * WebSocket query protocol. One socket per browser tab; every message is JSON.
 * A "run" executes one script (one or more statements) on the session of one editor tab.
 * ---------------------------------------------------------------------------------------- */

export const MAX_RESULT_ROWS = 100_000;
export const DEFAULT_RESULT_ROWS = 10_000;

const sessionTarget = {
  connectionId: z.uuid(),
  /** Editor tab id: each tab gets its own session (so transactions stay per tab). */
  sessionKey: z.string().min(1).max(100),
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
};

export const queryRunSchema = z.object({
  type: z.literal('query.run'),
  runId: z.string().min(1).max(100),
  ...sessionTarget,
  sql: z
    .string()
    .min(1)
    .max(16 * 1024 * 1024),
  maxRows: z.number().int().min(1).max(MAX_RESULT_ROWS).default(DEFAULT_RESULT_ROWS),
  /** 'results': stream result sets back. 'script': run a SQL file, report progress only. */
  mode: z.enum(['results', 'script']).default('results'),
  stopOnError: z.boolean().default(true),
  /** Set after the user confirmed the statements listed in a `query.confirm` message. */
  confirmed: z.boolean().default(false),
});
export type QueryRunMessage = z.input<typeof queryRunSchema>;

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), id: z.string() }),
  queryRunSchema,
  z.object({ type: z.literal('query.cancel'), runId: z.string() }),
  z.object({
    type: z.literal('tx'),
    action: z.enum(['begin', 'commit', 'rollback']),
    requestId: z.string(),
    ...sessionTarget,
  }),
  z.object({ type: z.literal('session.close'), connectionId: z.uuid(), sessionKey: z.string() }),
]);
export type ClientMessage = z.input<typeof clientMessageSchema>;

export type ConfirmReason =
  'production' | 'drop' | 'truncate' | 'deleteWithoutWhere' | 'updateWithoutWhere';

export type ServerMessage =
  | { type: 'hello'; userId: string }
  | { type: 'pong'; id: string; time: number }
  | { type: 'error'; message: string }
  /** Nothing ran: these statements need confirmation first. */
  | {
      type: 'query.confirm';
      runId: string;
      items: { index: number; sql: string; reasons: ConfirmReason[] }[];
    }
  | {
      type: 'query.statement';
      runId: string;
      index: number;
      total: number;
      sql: string;
      offset: number;
    }
  | { type: 'query.columns'; runId: string; index: number; columns: ResultColumn[] }
  | { type: 'query.rows'; runId: string; index: number; rows: CellValue[][] }
  | {
      type: 'query.statementDone';
      runId: string;
      index: number;
      rowCount: number;
      affectedRows?: number;
      truncated: boolean;
      durationMs: number;
      messages?: string[];
    }
  | {
      type: 'query.error';
      runId: string;
      index?: number;
      offset?: number;
      error: ApiError['error'];
    }
  | { type: 'query.progress'; runId: string; done: number; total: number; failed: number }
  | {
      type: 'query.done';
      runId: string;
      durationMs: number;
      executed: number;
      failed: number;
      cancelled: boolean;
      inTransaction: boolean;
    }
  | { type: 'tx.result'; requestId: string; inTransaction: boolean; error?: ApiError['error'] }
  /** A background job changed (progress, status, log). */
  | { type: 'job.update'; job: JobSummary };

/* ------------------------------------------------------------------------------------------
 * REST: history, saved queries, snippets, explain
 * ---------------------------------------------------------------------------------------- */

export const historyEntrySchema = z.object({
  id: z.string(),
  connectionId: z.string().nullable(),
  database: z.string().nullable(),
  sql: z.string(),
  status: z.enum(['ok', 'error', 'cancelled']),
  durationMs: z.number(),
  rowCount: z.number().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

export const historyQuerySchema = z.object({
  connectionId: z.uuid().optional(),
  search: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z.string().optional(),
});

export const savedQueryInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  folder: z.string().trim().max(200).default(''),
  sql: z.string().max(4 * 1024 * 1024),
  connectionId: z.uuid().nullable().optional(),
  database: z.string().max(256).nullable().optional(),
  schema: z.string().max(256).nullable().optional(),
});
export type SavedQueryInput = z.input<typeof savedQueryInputSchema>;

export const savedQuerySchema = savedQueryInputSchema.extend({
  id: z.string(),
  connectionId: z.string().nullable(),
  database: z.string().nullable(),
  schema: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SavedQuery = z.infer<typeof savedQuerySchema> & ItemSharing;

export const snippetInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  prefix: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[A-Za-z_][\w-]*$/, 'Letters, digits, _ and -'),
  body: z
    .string()
    .min(1)
    .max(64 * 1024),
  description: z.string().max(500).default(''),
});
export type SnippetInput = z.input<typeof snippetInputSchema>;
export const snippetSchema = snippetInputSchema.extend({ id: z.string(), builtIn: z.boolean() });
export type Snippet = z.infer<typeof snippetSchema>;

export const explainRequestSchema = z.object({
  sql: z
    .string()
    .min(1)
    .max(1024 * 1024),
  analyze: z.boolean().default(false),
  sessionKey: z.string().min(1).max(100).optional(),
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  confirmed: z.boolean().default(false),
});

/** Built-in snippets (Monaco snippet syntax: ${1:placeholder}). */
export const BUILTIN_SNIPPETS: Snippet[] = [
  {
    id: 'b-sel',
    builtIn: true,
    name: 'Select',
    prefix: 'sel',
    description: 'SELECT … FROM … WHERE',
    body: 'SELECT ${1:*}\nFROM ${2:table}\nWHERE ${3:condition};',
  },
  {
    id: 'b-selc',
    builtIn: true,
    name: 'Select count',
    prefix: 'selc',
    description: 'Row count',
    body: 'SELECT COUNT(*)\nFROM ${1:table};',
  },
  {
    id: 'b-ins',
    builtIn: true,
    name: 'Insert',
    prefix: 'ins',
    description: 'INSERT INTO … VALUES',
    body: 'INSERT INTO ${1:table} (${2:columns})\nVALUES (${3:values});',
  },
  {
    id: 'b-upd',
    builtIn: true,
    name: 'Update',
    prefix: 'upd',
    description: 'UPDATE … SET … WHERE',
    body: 'UPDATE ${1:table}\nSET ${2:column} = ${3:value}\nWHERE ${4:condition};',
  },
  {
    id: 'b-del',
    builtIn: true,
    name: 'Delete',
    prefix: 'del',
    description: 'DELETE FROM … WHERE',
    body: 'DELETE FROM ${1:table}\nWHERE ${2:condition};',
  },
  {
    id: 'b-join',
    builtIn: true,
    name: 'Join',
    prefix: 'join',
    description: 'INNER JOIN … ON',
    body: 'JOIN ${1:table} ${2:t} ON ${2:t}.${3:id} = ${4:other}.${5:id}',
  },
  {
    id: 'b-cte',
    builtIn: true,
    name: 'Common table expression',
    prefix: 'cte',
    description: 'WITH … AS (…)',
    body: 'WITH ${1:name} AS (\n  ${2:SELECT 1}\n)\nSELECT *\nFROM ${1:name};',
  },
  {
    id: 'b-grp',
    builtIn: true,
    name: 'Group by',
    prefix: 'grp',
    description: 'Aggregate with GROUP BY',
    body: 'SELECT ${1:column}, COUNT(*)\nFROM ${2:table}\nGROUP BY ${1:column}\nORDER BY 2 DESC;',
  },
  {
    id: 'b-case',
    builtIn: true,
    name: 'Case',
    prefix: 'case',
    description: 'CASE WHEN … END',
    body: 'CASE\n  WHEN ${1:condition} THEN ${2:result}\n  ELSE ${3:other}\nEND',
  },
  {
    id: 'b-ct',
    builtIn: true,
    name: 'Create table',
    prefix: 'ct',
    description: 'CREATE TABLE',
    body: 'CREATE TABLE ${1:name} (\n  id ${2:INTEGER} PRIMARY KEY,\n  ${3:column} ${4:VARCHAR(100)} NOT NULL\n);',
  },
];
