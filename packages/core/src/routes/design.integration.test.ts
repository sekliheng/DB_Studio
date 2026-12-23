import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up`. Creates and drops scratch objects named dbs_design_*.
let app: FastifyInstance;
let cookie: string;
let userId: string;

const ENGINES = {
  postgres: {
    conn: { engine: 'postgres', port: 15432, database: 'dbstudio' },
    path: { schema: 'public' },
    cleanup: ['DROP TABLE IF EXISTS public.dbs_design_t', 'DROP ROLE IF EXISTS dbs_design_role'],
    intType: 'integer',
  },
  mysql: {
    conn: { engine: 'mysql', port: 13306, database: 'shop' },
    path: { database: 'shop' },
    cleanup: [
      'DROP TABLE IF EXISTS shop.dbs_design_t',
      "DROP USER IF EXISTS 'dbs_design_role'@'%'",
    ],
    intType: 'int',
  },
} as const;

const ids: Record<string, string> = {};

const post = (url: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: `/api${url}`,
    headers: { cookie },
    payload: payload as Record<string, unknown>,
  });

async function cleanup() {
  for (const [key, e] of Object.entries(ENGINES))
    for (const sql of e.cleanup)
      await app.pool
        .run(userId, ids[key]!, { database: e.conn.database }, (s) => s.query(sql))
        .catch(() => undefined);
}

beforeAll(async () => {
  app = await testApp();
  const reg = await register(app, 'admin@example.com');
  cookie = reg.cookie;
  userId = reg.body.user.id;
  for (const [key, e] of Object.entries(ENGINES)) {
    const res = await post('/connections', {
      name: key,
      host: '127.0.0.1',
      username: 'dbstudio',
      password: 'dbstudio_pw',
      ...e.conn,
    });
    ids[key] = res.json().id;
  }
  await cleanup();
});
afterAll(async () => {
  await cleanup();
  await app?.close();
});

describe.each(Object.keys(ENGINES) as (keyof typeof ENGINES)[])('designers (%s)', (key) => {
  const e = ENGINES[key];
  const design = (body: object) =>
    post(`/connections/${ids[key]}/design`, { database: e.conn.database, ...body });
  const table = {
    ...e.path,
    name: 'dbs_design_t',
    columns: [
      { name: 'id', dataType: e.intType, nullable: false },
      { name: 'label', dataType: 'varchar', length: 40, nullable: true },
    ],
    primaryKey: { columns: ['id'] },
    indexes: [],
    foreignKeys: [],
    uniques: [],
    checks: [],
    triggers: [],
    options: {},
  };

  it('previews CREATE TABLE without running it, then executes', async () => {
    const preview = await design({ action: { kind: 'createTable', table } });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().statements[0]).toMatch(/^CREATE TABLE/);
    expect(preview.json().executed).toBeUndefined();

    const run = await design({ action: { kind: 'createTable', table }, execute: true });
    expect(run.statusCode).toBe(200);
    expect(run.json().executed).toBe(preview.json().statements.length);

    const meta = await app.inject({
      method: 'GET',
      url: `/api/connections/${ids[key]}/meta/table?${new URLSearchParams({ ...e.path, name: 'dbs_design_t', database: e.conn.database })}`,
      headers: { cookie },
    });
    expect(meta.json().table.columns.map((c: { name: string }) => c.name)).toEqual(['id', 'label']);
  });

  it('requires confirmation for destructive changes', async () => {
    const ref = { ...e.path, type: 'table', name: 'dbs_design_t' };
    const unconfirmed = await design({ action: { kind: 'truncate', ref }, execute: true });
    expect(unconfirmed.statusCode).toBe(409);
    expect(unconfirmed.json().error.code).toBe('CONFIRMATION_REQUIRED');
    const ok = await design({ action: { kind: 'truncate', ref }, execute: true, confirmed: true });
    expect(ok.statusCode).toBe(200);
  });

  it('reports the failing statement on error', async () => {
    const res = await design({
      action: { kind: 'createTable', table },
      execute: true,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.dbError.statement).toMatch(/CREATE TABLE/);
  });

  it('masks new passwords and reads accounts with grants', async () => {
    const user = {
      name: 'dbs_design_role',
      host: key === 'mysql' ? '%' : undefined,
      password: "S3cret'pw",
      login: true,
    };
    const preview = await design({ action: { kind: 'saveUser', user } });
    const text = preview.json().statements.join('\n');
    expect(text).not.toContain('S3cret');
    expect(text).toContain("'********'");
    expect((await design({ action: { kind: 'saveUser', user }, execute: true })).statusCode).toBe(
      200,
    );

    const grant = {
      level: 'table',
      ...e.path,
      object: 'dbs_design_t',
      privilege: 'SELECT',
      grantOption: false,
    };
    const userKey = { name: user.name, host: user.host };
    const g = await design({
      action: { kind: 'privileges', user: userKey, before: [], after: [grant] },
      execute: true,
    });
    expect(g.statusCode).toBe(200);

    const qs = new URLSearchParams({
      name: user.name,
      database: e.conn.database,
      ...(user.host ? { host: user.host } : {}),
    });
    const res = await app.inject({
      method: 'GET',
      url: `/api/connections/${ids[key]}/meta/user?${qs}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user.password).toBeUndefined();
    expect(body.catalog.table).toContain('SELECT');
    expect(
      body.grants
        .filter((x: { object?: string }) => x.object === 'dbs_design_t')
        .map((x: { privilege: string }) => x.privilege),
    ).toEqual(['SELECT']);

    // Revoking is destructive: needs confirmation.
    const revoke = await design({
      action: { kind: 'privileges', user: userKey, before: body.grants, after: [] },
      execute: true,
    });
    expect(revoke.json().error.code).toBe('CONFIRMATION_REQUIRED');
  });
});
