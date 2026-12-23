import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { startDesktopServer, type DesktopServer } from './desktop.js';

describe('desktop mode', () => {
  let server: DesktopServer;
  const web = mkdtempSync(join(tmpdir(), 'dbs-web-'));
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>DBStudio</title>');

  beforeAll(async () => {
    server = await startDesktopServer(
      loadConfig({
        APP_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
        APP_DB_URL: 'pglite://memory',
        LOG_LEVEL: 'silent',
        STATIC_DIR: web,
      }),
    );
  });
  afterAll(async () => {
    await server?.app.close();
  });

  const get = (url: string, cookie?: string) =>
    fetch(`http://127.0.0.1:${server.port}${url}`, {
      headers: cookie ? { cookie: `dbs_session=${cookie}` } : {},
    });

  it('listens on a random loopback port and signs the local admin in with the token', async () => {
    expect(server.port).toBeGreaterThan(0);
    const me = (await (await get('/api/auth/me', server.token)).json()) as {
      user: { role: string };
    };
    expect(me.user.role).toBe('admin');
    expect((await get('/api/auth/me')).status).toBe(401);
  });

  it('reports desktop mode and keeps registration closed', async () => {
    const cfg = await (await get('/api/auth/config')).json();
    expect(cfg).toEqual({ registrationOpen: false, needsSetup: false, desktop: true });
    const reg = await fetch(`http://127.0.0.1:${server.port}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'x@example.com',
        displayName: 'X',
        password: 'long enough pw',
      }),
    });
    expect(reg.status).toBe(403);
  });

  it('serves the web app, with index.html for client-side routes', async () => {
    const page = await get('/connections/abc');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>DBStudio</title>');
    const api = await get('/api/nope');
    expect(api.status).toBe(404);
    expect(((await api.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });
});
