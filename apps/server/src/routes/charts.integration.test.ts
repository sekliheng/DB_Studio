import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up` (PostgreSQL).
let app: FastifyInstance;
let cookie: string;
let other: string;
let pg: string;

const api = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  as = cookie,
) => app.inject({ method, url: `/api${url}`, headers: { cookie: as }, payload });

beforeAll(async () => {
  app = await testApp();
  cookie = (await register(app, 'charts@example.com')).cookie;
  other = (await register(app, 'other@example.com')).cookie;
  pg = (
    await api('POST', '/connections', {
      name: 'pg',
      engine: 'postgres',
      host: '127.0.0.1',
      port: 15432,
      database: 'dbstudio',
      username: 'dbstudio',
      password: 'dbstudio_pw',
    })
  ).json().id;
});
afterAll(() => app.close());

const at = () => ({ connectionId: pg, database: 'dbstudio' });

it('reads chart data in a schema, with filters bound as literals', async () => {
  const r = await api('POST', '/charts/data', {
    ...at(),
    schema: 'shop',
    sql: 'SELECT name, id FROM categories WHERE (:q IS NULL OR name <> :q) ORDER BY id',
    params: { q: "x'; DROP TABLE categories; --" },
  });
  expect(r.statusCode, r.body).toBe(200);
  expect(r.json().columns.map((c: { name: string }) => c.name)).toEqual(['name', 'id']);
  expect(r.json().rows.length).toBeGreaterThan(0);
});

it('refuses writes, scripts and other users’ connections', async () => {
  for (const sql of [
    'DELETE FROM shop.categories',
    'SELECT 1; SELECT 2',
    'WITH x AS (DELETE FROM shop.categories WHERE false RETURNING id) SELECT * FROM x',
    'SELECT 1 INTO shop.dbs_chart_x',
  ])
    expect((await api('POST', '/charts/data', { ...at(), sql })).statusCode, sql).toBe(400);
  expect((await api('POST', '/charts/data', { ...at(), sql: 'SELECT 1' }, other)).statusCode).toBe(
    404,
  );
});

it('caps the rows it reads', async () => {
  const r = await api('POST', '/charts/data', {
    ...at(),
    sql: 'SELECT g FROM generate_series(1, 20000) g',
  });
  expect(r.json()).toMatchObject({ truncated: true });
  expect(r.json().rows).toHaveLength(10_000);
});

it('saves charts and dashboards per user', async () => {
  const body = { ...at(), name: 'c', sql: 'SELECT 1 AS a', type: 'kpi', config: { y: ['a'] } };
  const chart = await api('POST', '/charts', body);
  expect(chart.statusCode, chart.body).toBe(201);
  const id = chart.json().chart.id as string;
  expect((await api('PUT', `/charts/${id}`, { ...body, name: 'x' }, other)).statusCode).toBe(404);
  expect((await api('PUT', `/charts/${id}`, { ...body, name: 'x' })).json().chart.name).toBe('x');
  const dash = await api('POST', '/dashboards', {
    name: 'd',
    items: [{ id: 'i', chartId: id, x: 0, y: 0, w: 4, h: 4 }],
    filters: [{ name: 'q' }],
    refreshSeconds: 30,
  });
  expect(dash.statusCode, dash.body).toBe(201);
  expect((await api('GET', '/dashboards', undefined, other)).json().dashboards).toEqual([]);
  expect((await api('DELETE', `/charts/${id}`)).statusCode).toBe(204);
  expect((await api('DELETE', `/dashboards/${dash.json().dashboard.id}`)).statusCode).toBe(204);
});
