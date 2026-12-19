import { z } from 'zod';
import { emailSchema, passwordSchema } from './auth.js';
import { roleSchema } from './roles.js';

/** What someone may do with a shared connection. `view` opens every session read-only. */
export const SHARE_LEVELS = ['view', 'use', 'edit'] as const;
export const shareLevelSchema = z.enum(SHARE_LEVELS);
export type ShareLevel = z.infer<typeof shareLevelSchema>;

/** The current user's access to a connection: its owner, or the highest level shared with them. */
export const connectionAccessSchema = z.enum(['owner', ...SHARE_LEVELS]);
export type ConnectionAccess = z.infer<typeof connectionAccessSchema>;

export const connectionShareSchema = z.object({
  id: z.string(),
  level: shareLevelSchema,
  user: z.object({ id: z.string(), email: z.string(), displayName: z.string() }).nullable(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type ConnectionShare = z.infer<typeof connectionShareSchema>;

export const shareConnectionSchema = z
  .object({
    email: emailSchema.optional(),
    projectId: z.uuid().optional(),
    level: shareLevelSchema,
  })
  .refine((v) => Boolean(v.email) !== Boolean(v.projectId), 'Choose a person or a project');
export type ShareConnection = z.input<typeof shareConnectionSchema>;

/* ---------------------------------------- projects ----------------------------------------- */

export const PROJECT_ROLES = ['viewer', 'editor'] as const;
export const projectRoleSchema = z.enum(PROJECT_ROLES);
export type ProjectRole = z.infer<typeof projectRoleSchema>;

export const projectSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The current user's role; the owner also manages members. */
  role: z.enum(['owner', ...PROJECT_ROLES]),
  ownerName: z.string(),
  members: z.number(),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const projectMemberSchema = z.object({
  userId: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: projectRoleSchema,
});
export type ProjectMember = z.infer<typeof projectMemberSchema>;

/** Things that can be placed in a project. */
export const SHARED_ITEM_KINDS = ['query', 'model', 'chart', 'dashboard', 'profile'] as const;
export const sharedItemKindSchema = z.enum(SHARED_ITEM_KINDS);
export type SharedItemKind = z.infer<typeof sharedItemKindSchema>;

export const sharedItemSchema = z.object({
  kind: sharedItemKindSchema,
  id: z.string(),
  name: z.string(),
  ownerName: z.string(),
  updatedAt: z.string(),
});
export type SharedItem = z.infer<typeof sharedItemSchema>;

export const projectDetailSchema = projectSummarySchema.extend({
  people: z.array(projectMemberSchema),
  items: z.array(sharedItemSchema),
  connections: z.array(z.object({ id: z.string(), name: z.string(), level: shareLevelSchema })),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const projectInputSchema = z.object({ name: z.string().trim().min(1).max(100) });
export const projectMemberInputSchema = z.object({ email: emailSchema, role: projectRoleSchema });

/** Sharing fields every saved item carries in responses. */
export interface ItemSharing {
  projectId: string | null;
  /** The current user created it (and may move or delete it). */
  mine: boolean;
  canEdit: boolean;
}

/* --------------------------------------- invitations --------------------------------------- */

export const invitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: roleSchema,
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type Invitation = z.infer<typeof invitationSchema>;

export const createInvitationSchema = z.object({ email: emailSchema, role: roleSchema });
/** The token appears once, in this response; only its hash is stored. */
export const invitationCreatedSchema = z.object({
  invitation: invitationSchema,
  token: z.string(),
});

export const invitationTokenSchema = z.object({ token: z.string().min(20).max(200) });
export const acceptInvitationSchema = invitationTokenSchema.extend({
  displayName: z.string().trim().min(1).max(100),
  password: passwordSchema,
});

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
