import { z } from 'zod';
import { connectionAccessSchema } from './collab.js';
import { engineSchema } from './engines.js';

/**
 * Secrets in write requests: `undefined` keeps the stored value, `null` clears it, a string sets it.
 * Secrets are never sent back to the browser; public shapes only carry `has…` flags.
 */
const secret = z
  .string()
  .max(64 * 1024)
  .nullable()
  .optional();

export const sslModeSchema = z.enum(['disable', 'prefer', 'require', 'verify-ca', 'verify-full']);
export type SslMode = z.infer<typeof sslModeSchema>;

export const advancedOptionsSchema = z.object({
  connectTimeoutMs: z.number().int().min(1000).max(300_000).optional(),
  queryTimeoutMs: z.number().int().min(0).max(86_400_000).optional(),
  keepAliveIntervalMs: z.number().int().min(0).max(3_600_000).optional(),
  encoding: z.string().max(40).optional(),
  initSql: z.string().max(20_000).optional(),
  /** Engine-specific extras (Oracle service name, Mongo authSource, …). */
  engineOptions: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

const sslInput = z.object({
  mode: sslModeSchema.default('disable'),
  ca: secret,
  cert: secret,
  key: secret,
  passphrase: secret,
});

const sshInput = z.object({
  enabled: z.boolean().default(false),
  host: z.string().trim().max(255).optional(),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().max(128).optional(),
  authType: z.enum(['password', 'key']).default('password'),
  password: secret,
  privateKey: secret,
  passphrase: secret,
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb color');

export const connectionInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  engine: engineSchema,
  groupId: z.uuid().nullable().optional(),
  color: hexColor.nullable().optional(),
  host: z.string().trim().max(255).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  username: z.string().max(128).optional(),
  password: secret,
  savePassword: z.boolean().default(true),
  database: z.string().max(128).optional(),
  filePath: z.string().max(1024).optional(),
  isProduction: z.boolean().default(false),
  readOnly: z.boolean().default(false),
  /** Record every statement of every user in the audit log. Only the owner can change it. */
  auditEnabled: z.boolean().optional(),
  advanced: advancedOptionsSchema.default({}),
  ssl: sslInput.default({ mode: 'disable' }),
  ssh: sshInput.default({ enabled: false, port: 22, authType: 'password' }),
});
export type ConnectionInput = z.input<typeof connectionInputSchema>;
export type ConnectionInputParsed = z.infer<typeof connectionInputSchema>;

/** Test an unsaved (or edited) connection. With `id`, omitted secrets come from the stored record. */
export const connectionTestRequestSchema = connectionInputSchema.extend({
  id: z.uuid().optional(),
});

export const publicConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  engine: engineSchema,
  groupId: z.string().nullable(),
  color: z.string().nullable(),
  sortOrder: z.number(),
  host: z.string().optional(),
  port: z.number().optional(),
  username: z.string().optional(),
  database: z.string().optional(),
  filePath: z.string().optional(),
  savePassword: z.boolean(),
  hasPassword: z.boolean(),
  isProduction: z.boolean(),
  /** Includes the effect of a `view` share. */
  readOnly: z.boolean(),
  auditEnabled: z.boolean(),
  access: connectionAccessSchema,
  /** Set when someone else shared this connection. */
  ownerName: z.string().nullable(),
  advanced: advancedOptionsSchema,
  ssl: z.object({
    mode: sslModeSchema,
    hasCa: z.boolean(),
    hasCert: z.boolean(),
    hasKey: z.boolean(),
    hasPassphrase: z.boolean(),
  }),
  ssh: z.object({
    enabled: z.boolean(),
    host: z.string().optional(),
    port: z.number(),
    username: z.string().optional(),
    authType: z.enum(['password', 'key']),
    hasPassword: z.boolean(),
    hasPrivateKey: z.boolean(),
    hasPassphrase: z.boolean(),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PublicConnection = z.infer<typeof publicConnectionSchema>;

export const connectionGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  sortOrder: z.number(),
});
export type ConnectionGroup = z.infer<typeof connectionGroupSchema>;
export const connectionGroupInputSchema = z.object({ name: z.string().trim().min(1).max(100) });

export const connectionsListResponseSchema = z.object({
  connections: z.array(publicConnectionSchema),
  groups: z.array(connectionGroupSchema),
});

export const reorderRequestSchema = z.object({
  connections: z
    .array(z.object({ id: z.uuid(), groupId: z.uuid().nullable(), sortOrder: z.number().int() }))
    .max(1000),
  groups: z
    .array(z.object({ id: z.uuid(), sortOrder: z.number().int() }))
    .max(1000)
    .default([]),
});

export const testConnectionResponseSchema = z.object({
  ok: z.literal(true),
  serverVersion: z.string(),
  durationMs: z.number(),
});

export const openConnectionRequestSchema = z.object({
  /** Needed when the connection does not save its password. Kept in server memory only. */
  password: z.string().max(1024).optional(),
});

export const exportConnectionsRequestSchema = z.object({
  ids: z.array(z.uuid()).optional(),
  includeSecrets: z.boolean().default(false),
  passphrase: z.string().min(8, 'Passphrase must be at least 8 characters').max(256),
});

/** Encrypted export file (AES-256-GCM, key from scrypt(passphrase)). */
export const connectionsExportFileSchema = z.object({
  /** `dbstudio-connections`: files exported before the rename still import. */
  format: z.enum(['treedb-connections', 'dbstudio-connections']),
  version: z.literal(1),
  kdf: z.object({
    name: z.literal('scrypt'),
    salt: z.string(),
    N: z.number(),
    r: z.number(),
    p: z.number(),
  }),
  iv: z.string(),
  tag: z.string(),
  data: z.string(),
});
export type ConnectionsExportFile = z.infer<typeof connectionsExportFileSchema>;

export const importConnectionsRequestSchema = z.object({
  file: connectionsExportFileSchema,
  passphrase: z.string().min(1).max(256),
});
