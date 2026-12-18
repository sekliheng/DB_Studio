import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

export type AppDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface AppDbHandle {
  db: AppDb;
  kind: 'postgres' | 'pglite';
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle');

/**
 * Opens the app metadata DB.
 * - `postgres://…` uses node-postgres (production / multi-user)
 * - `pglite://<dir>` uses embedded Postgres (single-user dev mode, no Docker needed)
 * - `pglite://memory` is in-memory (tests)
 */
export async function openAppDb(
  url: string,
  migrationsDir: string = MIGRATIONS_DIR,
): Promise<AppDbHandle> {
  if (url.startsWith('pglite://')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    const target = url.slice('pglite://'.length);
    let client;
    if (target === 'memory') {
      client = new PGlite();
    } else {
      mkdirSync(target, { recursive: true });
      client = new PGlite(target);
    }
    const db = drizzle(client, { schema }) as unknown as AppDb;
    return {
      db,
      kind: 'pglite',
      migrate: () => migrate(db as never, { migrationsFolder: migrationsDir }),
      close: () => client.close(),
    };
  }
  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    const pg = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const pool = new pg.default.Pool({ connectionString: url, max: 10 });
    const db = drizzle(pool, { schema }) as unknown as AppDb;
    return {
      db,
      kind: 'postgres',
      migrate: () => migrate(db as never, { migrationsFolder: migrationsDir }),
      close: () => pool.end(),
    };
  }
  throw new Error('APP_DB_URL must start with postgres://, postgresql:// or pglite://');
}
