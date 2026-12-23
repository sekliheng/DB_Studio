import { dirname, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

export type AppDb = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface AppDbHandle {
  db: AppDb;
  kind: 'pglite';
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle');

/**
 * Opens the app metadata DB.
 * - `pglite://<dir>` is embedded Postgres in a folder (the app data folder in the desktop app)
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
  throw new Error('APP_DB_URL must start with pglite://');
}
