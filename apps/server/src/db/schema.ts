import {
  bigint,
  boolean,
  integer,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['admin', 'developer', 'viewer']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  displayName: varchar('display_name', { length: 100 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull().default('developer'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Session cookies hold a random token; only its SHA-256 hash is stored here. */
export const sessions = pgTable(
  'sessions',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: varchar('user_agent', { length: 512 }),
    ip: varchar('ip', { length: 64 }),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

/** Key/value admin settings (network allow/block lists, etc. — used from Phase 1). */
export const appSettings = pgTable('app_settings', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A team's shared space: saved items and connections placed in it are visible to its members. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 100 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('projects_owner_idx').on(t.ownerId)],
);
export type ProjectRow = typeof projects.$inferSelect;

/** Members besides the owner. */
export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 12 }).notNull(), // viewer | editor
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index('project_members_user_idx').on(t.userId),
  ],
);

/** Account invitations. The link carries a random token; only its SHA-256 hash is stored. */
export const invitations = pgTable('invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  role: roleEnum('role').notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});
export type InvitationRow = typeof invitations.$inferSelect;

/** Each user's open tabs, so they follow the user to another browser. */
export const workspaces = pgTable('workspaces', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  state: jsonb('state').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const connectionGroups = pgTable(
  'connection_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 100 }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('connection_groups_owner_idx').on(t.ownerId)],
);

/** Non-secret settings. Shape: ConnectionSettings in services/connections.ts. */
export interface ConnectionSettingsJson {
  host?: string;
  port?: number;
  username?: string;
  database?: string;
  filePath?: string;
  advanced: Record<string, unknown>;
  ssl: { mode: string };
  ssh: {
    enabled: boolean;
    host?: string;
    port: number;
    username?: string;
    authType: 'password' | 'key';
  };
}

export const connections = pgTable(
  'connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id').references(() => connectionGroups.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 100 }).notNull(),
    engine: varchar('engine', { length: 20 }).notNull(),
    color: varchar('color', { length: 7 }),
    sortOrder: integer('sort_order').notNull().default(0),
    settings: jsonb('settings').$type<ConnectionSettingsJson>().notNull(),
    /** SecretBox envelope (AAD = connection id) of ConnectionSecrets JSON. */
    secrets: text('secrets'),
    savePassword: boolean('save_password').notNull().default(true),
    isProduction: boolean('is_production').notNull().default(false),
    readOnly: boolean('read_only').notNull().default(false),
    auditEnabled: boolean('audit_enabled').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('connections_owner_idx').on(t.ownerId)],
);

/** Who else may use a connection: exactly one of `userId` and `projectId` is set. */
export const connectionShares = pgTable(
  'connection_shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    level: varchar('level', { length: 8 }).notNull(), // view | use | edit
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('connection_shares_user_idx').on(t.connectionId, t.userId),
    uniqueIndex('connection_shares_project_idx').on(t.connectionId, t.projectId),
    index('connection_shares_by_user_idx').on(t.userId),
    index('connection_shares_by_project_idx').on(t.projectId),
  ],
);

/** One row per executed statement: the SQL editor history and the audit log. */
export const queryHistory = pgTable(
  'query_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    database: varchar('database', { length: 256 }),
    sql: text('sql').notNull(),
    status: varchar('status', { length: 12 }).notNull(), // ok | error | cancelled
    durationMs: integer('duration_ms').notNull(),
    rowCount: integer('row_count'),
    error: text('error'),
    /** Part of the audit log: the connection had auditing on. Kept when history is cleared. */
    audited: boolean('audited').notNull().default(false),
    /** Not shown in the user's own history (cleared, or written only for the audit log). */
    hidden: boolean('hidden').notNull().default(false),
    /** Kept for audited rows, so they stay readable after the connection is deleted. */
    connectionName: varchar('connection_name', { length: 100 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('query_history_user_idx').on(t.userId, t.createdAt),
    index('query_history_audit_idx').on(t.audited, t.createdAt),
  ],
);

export const savedQueries = pgTable(
  'saved_queries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Shared with the members of this project. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'cascade' }),
    folder: varchar('folder', { length: 200 }).notNull().default(''),
    name: varchar('name', { length: 200 }).notNull(),
    sql: text('sql').notNull(),
    database: varchar('database', { length: 256 }),
    schema: varchar('schema', { length: 256 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('saved_queries_owner_idx').on(t.ownerId)],
);

export const snippets = pgTable(
  'snippets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 100 }).notNull(),
    /** Autocomplete trigger word. */
    prefix: varchar('prefix', { length: 50 }).notNull(),
    body: text('body').notNull(),
    description: varchar('description', { length: 500 }).notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('snippets_owner_idx').on(t.ownerId)],
);

/** Uploaded files (import sources) and generated files (exports), stored under FILES_DIR. */
export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 256 }).notNull(),
    size: bigint('size', { mode: 'number' }).notNull().default(0),
    /** 'upload', 'export' or 'backup'. */
    origin: varchar('origin', { length: 16 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('files_owner_idx').on(t.ownerId), index('files_expires_idx').on(t.expiresAt)],
);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    spec: jsonb('spec').notNull(),
    status: varchar('status', { length: 16 }).notNull(),
    /** done/total/failed/items: the live JobSummary progress fields. */
    progress: jsonb('progress').notNull(),
    log: jsonb('log').notNull().default([]),
    error: jsonb('error'),
    fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
    /** JobResult: data sync counts, the backup created. */
    result: jsonb('result'),
    profileId: uuid('profile_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('jobs_owner_idx').on(t.ownerId, t.createdAt)],
);

/** Saved wizard settings that can be run again (and scheduled in Phase 9). */
/** Backups created by backup jobs; the SQL dump itself is a kept file in the file store. */
export const backups = pgTable(
  'backups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Kept when the connection is deleted, so the backup can still be restored elsewhere. */
    connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    connectionName: varchar('connection_name', { length: 200 }).notNull(),
    engine: varchar('engine', { length: 32 }).notNull(),
    database: varchar('database', { length: 256 }),
    schema: varchar('schema', { length: 256 }),
    name: varchar('name', { length: 200 }).notNull(),
    /** BackupObject[] in restore order. */
    objects: jsonb('objects').notNull(),
    includeData: boolean('include_data').notNull(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('backups_owner_idx').on(t.ownerId, t.createdAt)],
);

export type BackupRow = typeof backups.$inferSelect;

export const jobProfiles = pgTable(
  'job_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Shared with the members of this project. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    spec: jsonb('spec').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('job_profiles_owner_idx').on(t.ownerId)],
);

export type UserRow = typeof users.$inferSelect;
export type ConnectionRow = typeof connections.$inferSelect;
export type ConnectionGroupRow = typeof connectionGroups.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type JobProfileRow = typeof jobProfiles.$inferSelect;

/** Data models (ER diagrams): the whole document is one JSON value, saved as a unit. */
export const models = pgTable(
  'models',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Shared with the members of this project. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 200 }).notNull(),
    engine: varchar('engine', { length: 32 }).notNull(),
    /** ModelDocument. */
    document: jsonb('document').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('models_owner_idx').on(t.ownerId, t.updatedAt)],
);
export type ModelRow = typeof models.$inferSelect;

/** Automation: batch jobs of SQL and profile steps, run on demand or on a cron schedule. */
export const automations = pgTable(
  'automations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    description: text('description'),
    steps: jsonb('steps').notNull(),
    continueOnError: boolean('continue_on_error').notNull().default(false),
    /** { cron, timezone } or null (manual only). */
    schedule: jsonb('schedule'),
    enabled: boolean('enabled').notNull().default(true),
    notify: jsonb('notify').notNull(),
    confirmed: boolean('confirmed').notNull().default(false),
    /** Claimed atomically by the scheduler (compare-and-set), so one server instance runs it. */
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastJobId: uuid('last_job_id'),
    lastStatus: varchar('last_status', { length: 16 }),
    notifyError: text('notify_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('automations_owner_idx').on(t.ownerId),
    index('automations_due_idx').on(t.enabled, t.nextRunAt),
  ],
);
export type AutomationRow = typeof automations.$inferSelect;

/** Charts: a SELECT on a connection plus how to draw its result. */
export const charts = pgTable(
  'charts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Shared with the members of this project. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 200 }).notNull(),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    database: varchar('database', { length: 256 }),
    schema: varchar('schema', { length: 256 }),
    sql: text('sql').notNull(),
    type: varchar('type', { length: 16 }).notNull(),
    config: jsonb('config').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('charts_owner_idx').on(t.ownerId)],
);
export type ChartRow = typeof charts.$inferSelect;

/** Dashboards: a grid of charts with shared filters and auto refresh. */
export const dashboards = pgTable(
  'dashboards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Shared with the members of this project. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 200 }).notNull(),
    items: jsonb('items').notNull(),
    filters: jsonb('filters').notNull(),
    refreshSeconds: integer('refresh_seconds'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('dashboards_owner_idx').on(t.ownerId)],
);
export type DashboardRow = typeof dashboards.$inferSelect;
