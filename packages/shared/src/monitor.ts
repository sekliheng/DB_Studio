import { z } from 'zod';

/** One session/connection on the server (process list). */
export interface ProcessInfo {
  /** Engine id: MySQL thread id, PostgreSQL pid, SQL Server session id, Oracle "sid,serial#". */
  id: string;
  user?: string;
  host?: string;
  database?: string;
  /** Command or session state (Query, Sleep, active, idle in transaction...). */
  state?: string;
  /** Seconds in the current state or statement. */
  seconds?: number;
  /** Statement currently running (truncated by the driver). */
  sql?: string;
  /** Client program, when the engine reports it. */
  program?: string;
  /** True for DBStudio's own session that read the list. */
  self?: boolean;
}

export interface ServerVariable {
  name: string;
  value: string;
  description?: string;
  /** Unit (PostgreSQL: kB, ms...), category or scope, for display. */
  unit?: string;
  category?: string;
  /** Whether DBStudio can change it (dynamic global variable, ALTER SYSTEM...). */
  editable: boolean;
  /** The change only takes effect after a restart. */
  restart?: boolean;
}

/**
 * A snapshot of server counters. Cumulative counters (queries, transactions, bytes) are turned
 * into per-second rates by the client from two snapshots.
 */
export interface ServerStatus {
  at: string;
  connections?: number;
  /** Sessions running a statement right now. */
  active?: number;
  queries?: number;
  transactions?: number;
  bytesIn?: number;
  bytesOut?: number;
  uptimeSeconds?: number;
  /** Every counter the engine reports (name → value), for the status table. */
  counters: { name: string; value: string }[];
}

export const killProcessSchema = z.object({
  id: z.string().min(1).max(100),
  /** Cancel only the running statement (MySQL KILL QUERY, pg_cancel_backend). */
  queryOnly: z.boolean().default(false),
  /** Run it; without this the server returns the SQL only. */
  execute: z.boolean().default(false),
  confirm: z.boolean().optional(),
});
export type KillProcessRequest = z.infer<typeof killProcessSchema>;

export const setVariableSchema = z.object({
  name: z.string().min(1).max(200),
  value: z.string().max(10_000),
  /** Run it; without this the server returns the SQL only. */
  execute: z.boolean().default(false),
  confirm: z.boolean().optional(),
});
export type SetVariableRequest = z.infer<typeof setVariableSchema>;
