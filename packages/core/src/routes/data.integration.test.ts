import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up`. Each engine gets a scratch table that the tests edit.
let app: FastifyInstance;
let cookie: string;

const ENGINES = {
  postgres: {
    conn: { engine: 'postgres', port: 15432, database: 'dbstudio' },
    table: { schema: 'public', name: 'dbs_data_test' },
    ddl: [
      'DROP TABLE IF EXISTS public.dbs_data_test',
      `CREATE TABLE public.dbs_data_test (id int PRIMARY KEY, name text, tags text[], qty int DEFAULT 5, raw bytea)`,
    ],
  },
  mysql: {
    conn: { engine: 'mysql', port: 13306, database: 'shop' },
    table: { database: 'shop', name: 'dbs_data_test' },
    ddl: [
      'DROP TABLE IF EXISTS shop.dbs_data_test',
      'CREATE TABLE shop.dbs_data_test (id int PRIMARY KEY, name varchar(50), tags json, qty int DEFAULT 5, raw blob)',
    ],
  },
} as const;

const ids: Record<string, string> = {};

async function post(url: string, payload: object) {
  return app.inject({
    method: 'POST',
    url: `/api${url}`,
    headers: { cookie },
    payload: payload as Record<string, unknown>,
  });
}

beforeAll(async () => {
  app = await testApp();
  const reg = await register(app, 'admin@example.com');
  cookie = reg.cookie;
  for (const [key, e] of Object.entries(ENGINES)) {
    const res = await post('/connections', {
      name: key,
      host: '127.0.0.1',
      username: 'dbstudio',
      password: 'dbstudio_pw',
      ...e.conn,
    });
    ids[key] = res.json().id;
    for (const sql of e.ddl)
      await app.pool.run(reg.body.user.id, ids[key]!, { database: e.conn.database }, (s) =>
        s.query(sql),
      );
  }
});
afterAll(async () => {
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
  for (const [key, e] of Object.entries(ENGINES))
    await app.pool
      .run(me.json().user.id, ids[key]!, { database: e.conn.database }, (s) => s.query(e.ddl[0]))
      .catch(() => undefined);
  await app?.close();
});

describe.each(Object.keys(ENGINES) as (keyof typeof ENGINES)[])('data editor (%s)', (key) => {
  const e = ENGINES[key];
  const changes = (body: Record<string, unknown>) =>
    post(`/connections/${ids[key]}/data/changes`, { table: e.table, ...body });
  const page = (body: Record<string, unknown> = {}) =>
    post(`/connections/${ids[key]}/data/page`, { table: e.table, tiebreak: ['id'], ...body });

  it('previews and applies inserts in one transaction', async () => {
    const rows = [1, 2, 3].map((id) => ({
      kind: 'insert',
      values: { id, name: `row ${id}`, ...(id === 3 ? { qty: { $default: true } } : { qty: id }) },
    }));
    const preview = await changes({ changes: rows, preview: true });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().statements).toHaveLength(3);
    expect(preview.json().affected).toBeUndefined();

    const applied = await changes({ changes: rows });
    expect(applied.statusCode, applied.body).toBe(200);
    expect(applied.json().affected).toEqual([1, 1, 1]);

    const p = await page({ sort: [{ column: 'id', dir: 'desc' }], limit: 2 });
    expect(p.statusCode, p.body).toBe(200);
    const body = p.json();
    expect(body.hasMore).toBe(true);
    expect(body.rows.map((r: unknown[]) => r[0])).toEqual([3, 2]);
    expect(body.rows[0][3]).toBe(5); // DEFAULT
  });

  it('filters with the builder and a raw WHERE, and counts', async () => {
    const filter = {
      kind: 'group',
      op: 'or',
      children: [
        { kind: 'cond', column: 'name', op: 'contains', value: 'ROW 1' },
        { kind: 'cond', column: 'id', op: 'eq', value: '3' },
      ],
    };
    const p = await page({ filter, where: 'qty >= 1' });
    expect(p.json().rows.map((r: unknown[]) => r[0])).toEqual([1, 3]);
    const c = await post(`/connections/${ids[key]}/data/count`, { table: e.table, filter });
    expect(c.json()).toEqual({ count: 2 });
  });

  it('rejects a raw WHERE that tries to start another statement', async () => {
    const p = await page({ where: '1=1; DROP TABLE x' });
    expect(p.statusCode).toBe(400);
    expect((await page({ where: '1=1) OR (1=1' })).statusCode).toBe(400);
  });

  it('updates by key and reports a conflict when the row is gone', async () => {
    const ok = await changes({
      changes: [
        {
          kind: 'update',
          key: { id: 2 },
          values: { name: "it's \\ fine", raw: { $binary: 'AQID' } },
        },
      ],
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const p = await page({ filter: { kind: 'cond', column: 'id', op: 'eq', value: '2' } });
    expect(p.json().rows[0][1]).toBe("it's \\ fine");
    expect(p.json().rows[0][4]).toEqual({ $binary: 'AQID' });

    // Second update is valid, but the third targets a missing row: everything rolls back.
    const bad = await changes({
      changes: [
        { kind: 'update', key: { id: 1 }, values: { name: 'changed' } },
        { kind: 'update', key: { id: 99 }, values: { name: 'nope' } },
      ],
    });
    expect(bad.statusCode).toBe(409);
    expect(bad.json().error.code).toBe('ROW_CONFLICT');
    const again = await page({ filter: { kind: 'cond', column: 'id', op: 'eq', value: '1' } });
    expect(again.json().rows[0][1]).toBe('row 1');
  });

  it('requires confirmation to delete', async () => {
    const del = { changes: [{ kind: 'delete', key: { id: 3 } }] };
    const first = await changes(del);
    expect(first.statusCode).toBe(409);
    expect(first.json().error.code).toBe('CONFIRMATION_REQUIRED');
    const second = await changes({ ...del, confirmed: true });
    expect(second.statusCode).toBe(200);
    expect(second.json().affected).toEqual([1]);
  });
});
