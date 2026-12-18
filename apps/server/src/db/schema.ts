import {
  boolean,
  integer,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('connections_owner_idx').on(t.ownerId)],
);

export type UserRow = typeof users.$inferSelect;
export type ConnectionRow = typeof connections.$inferSelect;
export type ConnectionGroupRow = typeof connectionGroups.$inferSelect;
