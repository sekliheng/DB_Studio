import { userInfo } from 'node:os';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import type { AppConfig } from './config.js';
import { users } from './db/schema.js';
import { randomToken } from './security/crypto.js';
import { hashPassword } from './security/password.js';

export const LOCAL_USER_EMAIL = 'local@desktop.invalid';

/**
 * The desktop app has one local user: the admin, created on first start. It has a random password
 * nobody knows; the desktop shell signs it in with a session token instead.
 */
export async function ensureLocalUser(app: FastifyInstance): Promise<string> {
  const [admin] = await app.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'))
    .orderBy(asc(users.createdAt))
    .limit(1);
  if (admin) return admin.id;
  let name = 'Local user';
  try {
    name = userInfo().username || name;
  } catch {
    // no user info (sandboxed); keep the default
  }
  const [created] = await app.db
    .insert(users)
    .values({
      email: LOCAL_USER_EMAIL,
      displayName: name.slice(0, 100),
      passwordHash: await hashPassword(randomToken(32)),
      role: 'admin',
    })
    .returning({ id: users.id });
  return created!.id;
}

export interface DesktopServer {
  app: FastifyInstance;
  /** Port on 127.0.0.1 (random, chosen by the OS). */
  port: number;
  /** Session token for the shell to set as the session cookie. */
  token: string;
}

/** Start the server for the desktop shell: loopback only, random port, local user signed in. */
export async function startDesktopServer(config: AppConfig): Promise<DesktopServer> {
  const app = await buildApp({
    ...config,
    APP_MODE: 'desktop',
    ALLOW_REGISTRATION: false,
    HOST: '127.0.0.1',
  });
  const userId = await ensureLocalUser(app);
  const { token } = await app.sessions.create(userId, { userAgent: 'DBStudio desktop' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { app, port, token };
}
