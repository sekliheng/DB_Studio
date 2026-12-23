import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../config.js';
import { buildApp } from '../app.js';

export async function testApp(env: Record<string, string> = {}): Promise<FastifyInstance> {
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_MASTER_KEY: randomBytes(32).toString('base64'),
    APP_DB_URL: 'pglite://memory',
    LOG_LEVEL: 'silent',
    SCHEDULER_TICK_MS: '0',
    FILES_DIR: join(tmpdir(), `dbstudio-files-${randomBytes(6).toString('hex')}`),
    ...env,
  });
  const app = await buildApp(config);
  await app.ready();
  return app;
}

export function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return String(first).split(';')[0]!;
}

export async function register(
  app: FastifyInstance,
  email: string,
  password = 'correct horse battery',
): Promise<{ cookie: string; body: { user: { id: string; role: string } } }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password, displayName: email.split('@')[0] },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  return { cookie: cookieFrom(res), body: res.json() };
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
