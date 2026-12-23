import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../config.js';
import { buildApp } from '../app.js';
import { count } from 'drizzle-orm';
import { users } from '../db/schema.js';
import { SESSION_COOKIE } from '../auth/sessions.js';

export async function testApp(env: Record<string, string> = {}): Promise<FastifyInstance> {
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    APP_DB_URL: 'pglite://memory',
    LOG_LEVEL: 'silent',
    SCHEDULER_TICK_MS: '0',
    FILES_DIR: join(tmpdir(), `treedb-files-${randomBytes(6).toString('hex')}`),
    ...env,
  });
  const app = await buildApp(config);
  await app.ready();
  return app;
}

/**
 * Create a user and sign it in; returns the session cookie. The first user is the admin, later
 * ones developers (tests of role checks). There is no registration endpoint in the app.
 */
export async function register(
  app: FastifyInstance,
  email: string,
): Promise<{ cookie: string; body: { user: { id: string; role: string } } }> {
  const [{ n } = { n: 0 }] = await app.db.select({ n: count() }).from(users);
  const [user] = await app.db
    .insert(users)
    .values({
      email,
      displayName: email.split('@')[0]!,
      passwordHash: '!',
      role: n === 0 ? 'admin' : 'developer',
    })
    .returning();
  const { token } = await app.sessions.create(user!.id, {});
  return {
    cookie: `${SESSION_COOKIE}=${token}`,
    body: { user: { id: user!.id, role: user!.role } },
  };
}

/** Whether a TCP port on localhost answers (SQL Server and Oracle containers are opt-in). */
export const portOpen = async (port: number): Promise<boolean> => {
  const { createConnection } = await import('node:net');
  return new Promise<boolean>((resolve) => {
    const s = createConnection({ host: '127.0.0.1', port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
    s.setTimeout(500, () => (s.destroy(), resolve(false)));
  });
};
