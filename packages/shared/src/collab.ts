import { z } from 'zod';

/**
 * Access levels of connections shared on the former multi-user server. Rows from that time may
 * still carry them; `view` opens every session read-only.
 */
export const SHARE_LEVELS = ['view', 'use', 'edit'] as const;
export const shareLevelSchema = z.enum(SHARE_LEVELS);
export type ShareLevel = z.infer<typeof shareLevelSchema>;

/** The current user's access to a connection: its owner, or the highest level shared with them. */
export const connectionAccessSchema = z.enum(['owner', ...SHARE_LEVELS]);
export type ConnectionAccess = z.infer<typeof connectionAccessSchema>;

/** Sharing fields every saved item carries in responses. */
export interface ItemSharing {
  projectId: string | null;
  /** The current user created it (and may move or delete it). */
  mine: boolean;
  canEdit: boolean;
}

/* ------------------------------------------ audit ------------------------------------------ */

export const auditQuerySchema = z.object({
  connectionId: z.uuid().optional(),
  userId: z.uuid().optional(),
  search: z.string().max(200).optional(),
  status: z.enum(['ok', 'error', 'cancelled']).optional(),
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type AuditQuery = z.input<typeof auditQuerySchema>;

export interface AuditEntry {
  id: string;
  user: { id: string; displayName: string; email: string };
  connectionId: string | null;
  connectionName: string;
  database: string | null;
  sql: string;
  status: 'ok' | 'error' | 'cancelled';
  durationMs: number;
  rowCount: number | null;
  error: string | null;
  createdAt: string;
}

/* ---------------------------------------- workspace ---------------------------------------- */

/** Open tabs, stored as the browser sends them; the size is bounded by the body limit. */
export const workspaceStateSchema = z.object({
  tabs: z
    .array(
      z.object({
        id: z.string().max(200),
        kind: z.string().max(40),
        title: z.string().max(500),
        translate: z.boolean().optional(),
        state: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(200),
  activeId: z.string().max(200).nullable(),
});
export type WorkspaceStateInput = z.infer<typeof workspaceStateSchema>;
export const workspaceResponseSchema = z.object({
  state: workspaceStateSchema.nullable(),
  updatedAt: z.string().nullable(),
});
