import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up` (MySQL :13306, Postgres :15432, sshd :12222).
let app: FastifyInstance;
let cookie: string;

beforeAll(async () => {
  app = await testApp();
  cookie = (await register(app, 'admin@example.com')).cookie;
});
afterAll(async () => app?.close());

const create = async (payload: object) => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/connections',
    headers: { cookie },
    payload,
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
};
const get = (url: string) => app.inject({ url, headers: { cookie } });

const PG = {
  name: 'pg',
  engine: 'postgres',
  host: 'localhost',
  port: 15432,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'dbstudio',
};
const MY = {
  name: 'my',
  engine: 'mysql',
  host: '127.0.0.1',
  port: 13306,
  username: 'dbstudio',
  password: 'dbstudio_pw',
};

describe('connections against real databases', () => {
  it('tests connections and reports readable failures', async () => {
    const ok = await app.inject({
      method: 'POST',
      url: '/api/connections/test',
      headers: { cookie },
      payload: PG,
    });
    expect(ok.json()).toMatchObject({
      ok: true,
      serverVersion: expect.stringContaining('PostgreSQL 16'),
    });

    const bad = await app.inject({
      method: 'POST',
      url: '/api/connections/test',
      headers: { cookie },
      payload: { ...PG, password: 'wrong' },
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toMatchObject({ code: 'DB_ERROR', dbError: { code: '28P01' } });
    expect(bad.json().error.message).toMatch(/password authentication failed/);

    const refused = await app.inject({
      method: 'POST',
      url: '/api/connections/test',
      headers: { cookie },
      payload: { ...MY, port: 1 },
    });
    expect(refused.json().error.message).toMatch(/ECONNREFUSED/);
  });

  it('browses postgres: databases → schemas → objects → structure → DDL', async () => {
    const id = await create(PG);
    const info = (
      await app.inject({
        method: 'POST',
        url: `/api/connections/${id}/open`,
        headers: { cookie },
        payload: {},
      })
    ).json();
    expect(info.server.versionNumber).toMatch(/^16/);
    expect(info.capabilities.schemas).toBe(true);
    expect((await get(`/api/connections/${id}/meta/databases`)).json().databases).toContain(
      'dbstudio',
    );
    expect(
      (await get(`/api/connections/${id}/meta/schemas?database=dbstudio`)).json().schemas,
    ).toEqual(expect.arrayContaining(['shop', 'reporting']));
    // A second database gets its own session (Postgres sessions are database-scoped).
    expect(
      (await get(`/api/connections/${id}/meta/schemas?database=postgres`)).json().schemas,
    ).toContain('public');
    const objs = (
      await get(`/api/connections/${id}/meta/objects?database=dbstudio&schema=shop&type=table`)
    ).json().objects;
    expect(objs.map((o: { name: string }) => o.name)).toContain('products');
    const table = (
      await get(`/api/connections/${id}/meta/table?database=dbstudio&schema=shop&name=products`)
    ).json().table;
    expect(table.primaryKey.columns).toEqual(['id']);
    const ddl = (
      await get(
        `/api/connections/${id}/meta/ddl?database=dbstudio&schema=shop&type=view&name=v_order_summary`,
      )
    ).json().ddl;
    expect(ddl).toMatch(/^CREATE OR REPLACE VIEW/);
    const unsupported = await get(
      `/api/connections/${id}/meta/objects?database=dbstudio&schema=shop&type=event`,
    );
    expect(unsupported.json().error.code).toBe('NOT_SUPPORTED');
    const missing = await get(
      `/api/connections/${id}/meta/table?database=dbstudio&schema=shop&name=nope`,
    );
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error.message).toMatch(/does not exist/);

    await app.inject({ method: 'POST', url: `/api/connections/${id}/close`, headers: { cookie } });
    expect(app.pool.isOpen(expect.any(String) as unknown as string, id)).toBe(false);
  });

  it('browses mysql databases and objects', async () => {
    const id = await create(MY);
    expect((await get(`/api/connections/${id}/meta/databases`)).json().databases).toEqual(
      expect.arrayContaining(['shop', 'hr']),
    );
    const events = (
      await get(`/api/connections/${id}/meta/objects?database=shop&type=event`)
    ).json().objects;
    expect(events.map((o: { name: string }) => o.name)).toEqual(['ev_purge_audit_log']);
    const ddl = (
      await get(`/api/connections/${id}/meta/ddl?database=shop&type=table&name=orders`)
    ).json().ddl;
    expect(ddl).toMatch(/^CREATE TABLE `orders`/);
  });

  it('asks for the password when it is not saved, and keeps it in memory only', async () => {
    const id = await create({ ...PG, savePassword: false, password: undefined });
    const first = await get(`/api/connections/${id}/meta/databases`);
    expect(first.statusCode).toBe(401);
    expect(first.json().error.code).toBe('PASSWORD_REQUIRED');
    const open = await app.inject({
      method: 'POST',
      url: `/api/connections/${id}/open`,
      headers: { cookie },
      payload: { password: 'dbstudio_pw' },
    });
    expect(open.statusCode).toBe(200);
    expect((await get(`/api/connections/${id}/meta/databases`)).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `/api/connections/${id}/close`, headers: { cookie } });
    expect((await get(`/api/connections/${id}/meta/databases`)).json().error.code).toBe(
      'PASSWORD_REQUIRED',
    );
  });

  it('connects through an SSH tunnel', async () => {
    const viaSsh = {
      ...PG,
      name: 'pg via ssh',
      host: 'postgres', // resolved by the bastion inside the Docker network
      port: 5432,
      ssh: {
        enabled: true,
        host: '127.0.0.1',
        port: 12222,
        username: 'tunnel',
        authType: 'password',
        password: 'tunnel_pw',
      },
    };
    const test = await app.inject({
      method: 'POST',
      url: '/api/connections/test',
      headers: { cookie },
      payload: viaSsh,
    });
    expect(test.json()).toMatchObject({ ok: true });
    const id = await create(viaSsh);
    expect(
      (await get(`/api/connections/${id}/meta/schemas?database=dbstudio`)).json().schemas,
    ).toContain('shop');

    const badSsh = await app.inject({
      method: 'POST',
      url: '/api/connections/test',
      headers: { cookie },
      payload: { ...viaSsh, ssh: { ...viaSsh.ssh, password: 'wrong' } },
    });
    expect(badSsh.json().error.message).toMatch(/^SSH: /);
  });

  it('reconnects transparently after the server drops the session', async () => {
    const id = await create(PG);
    expect((await get(`/api/connections/${id}/meta/databases`)).statusCode).toBe(200);
    // Kill our own backend from a second connection.
    const killer = await create({ ...PG, name: 'killer' });
    await app.pool.run(
      (await app.inject({ url: '/api/auth/me', headers: { cookie } })).json().user.id,
      killer,
      {},
      async (s) => {
        await s.query(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'DBStudio Web' AND pid <> pg_backend_pid()",
        );
      },
    );
    await new Promise((r) => setTimeout(r, 200));
    const again = await get(`/api/connections/${id}/meta/databases`);
    expect(again.statusCode).toBe(200);
  });
});
