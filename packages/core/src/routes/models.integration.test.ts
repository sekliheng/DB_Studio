import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { JobDetail, ModelDocument, SchemaDiffItem } from '@dbstudio/shared';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up` (PostgreSQL and MySQL).
let app: FastifyInstance;
let cookie: string;
let userId: string;
const ids = { pg: '', my: '' };
const SCHEMAS = ['dbs_model_a', 'dbs_model_b'];

const run = (id: string, database: string | undefined, sql: string) =>
  app.pool.run(userId, id, { database }, (s) => s.query(sql));

async function api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: { cookie },
    payload: payload as Record<string, unknown> | undefined,
  });
}

async function runJob(body: object): Promise<JobDetail> {
  const res = await api('POST', '/jobs', body);
  expect(res.statusCode, res.body).toBe(202);
  const id = res.json().job.id as string;
  for (let i = 0; i < 300; i++) {
    const job = (await api('GET', `/jobs/${id}`)).json().job as JobDetail;
    if (!['queued', 'running'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job did not finish');
}

const pg = (schema: string) => ({ connectionId: ids.pg, database: 'dbstudio', schema });
const statusOf = (items: SchemaDiffItem[]) =>
  Object.fromEntries(items.map((i) => [i.name, i.status]));

beforeAll(async () => {
  app = await testApp();
  const reg = await register(app, 'models@example.com');
  cookie = reg.cookie;
  userId = reg.body.user.id;
  const conn = async (body: object) =>
    (await api('POST', '/connections', body)).json().id as string;
  const server = { host: '127.0.0.1', username: 'dbstudio', password: 'dbstudio_pw' };
  ids.pg = await conn({
    name: 'pg',
    engine: 'postgres',
    port: 15432,
    database: 'dbstudio',
    ...server,
  });
  ids.my = await conn({ name: 'my', engine: 'mysql', port: 13306, database: 'shop', ...server });
  for (const sql of [
    ...SCHEMAS.map((s) => `DROP SCHEMA IF EXISTS ${s} CASCADE`),
    ...SCHEMAS.map((s) => `CREATE SCHEMA ${s}`),
    `CREATE TABLE dbs_model_a.author (id serial PRIMARY KEY, email varchar(120) NOT NULL UNIQUE)`,
    `CREATE TABLE dbs_model_a.book (id int PRIMARY KEY, author_id int NOT NULL
       REFERENCES dbs_model_a.author(id) ON DELETE CASCADE, title text, price numeric(8,2) DEFAULT 0)`,
    `CREATE INDEX book_title_ix ON dbs_model_a.book (title)`,
    `CREATE TABLE dbs_model_a.bio (author_id int PRIMARY KEY REFERENCES dbs_model_a.author(id), body text)`,
  ])
    await run(ids.pg, 'dbstudio', sql);
});

afterAll(async () => {
  for (const s of SCHEMAS)
    await run(ids.pg, 'dbstudio', `DROP SCHEMA IF EXISTS ${s} CASCADE`).catch(() => {});
  await run(
    ids.my,
    'shop',
    'DROP TABLE IF EXISTS shop.dbs_model_book, shop.dbs_model_author',
  ).catch(() => {});
  await app.close();
});

describe('data models', () => {
  let doc: ModelDocument;
  let modelId: string;

  it('reverse engineers a schema with relationships', async () => {
    const res = await api('POST', '/models/reverse', { source: pg('dbs_model_a') });
    expect(res.statusCode, res.body).toBe(200);
    doc = res.json().document;
    expect(doc.entities.map((e) => e.name).sort()).toEqual(['author', 'bio', 'book']);
    const card = doc.relationships.map((r) => r.cardinality).sort();
    expect(card).toEqual(['1:1', '1:N']);
  });

  it('saves, lists, updates and deletes models', async () => {
    const created = await api('POST', '/models', { name: 'Library', document: doc });
    expect(created.statusCode, created.body).toBe(201);
    modelId = created.json().model.id;
    const list = (await api('GET', '/models')).json().models;
    expect(list).toMatchObject([{ id: modelId, name: 'Library', entities: 3, engine: 'postgres' }]);
    const renamed = await api('PUT', `/models/${modelId}`, { name: 'Library 2', document: doc });
    expect(renamed.json().model.name).toBe('Library 2');
    const tmp = (await api('POST', '/models', { name: 'tmp', document: doc })).json().model.id;
    expect((await api('DELETE', `/models/${tmp}`)).statusCode).toBe(204);
    expect((await api('GET', `/models/${tmp}`)).statusCode).toBe(404);
  });

  it('forward engineers DDL with foreign keys after the tables', async () => {
    const res = await api('POST', '/models/ddl', { document: { ...doc, schema: 'dbs_model_b' } });
    expect(res.statusCode, res.body).toBe(200);
    const sql = res.json().statements.join('\n');
    expect(sql.indexOf('CREATE TABLE dbs_model_b.author')).toBeGreaterThanOrEqual(0);
    expect(sql.lastIndexOf('CREATE TABLE')).toBeLessThan(sql.indexOf('FOREIGN KEY'));
  });

  it('syncs the model into an empty schema, then compares as identical', async () => {
    const before = await api('POST', `/models/${modelId}/compare`, { target: pg('dbs_model_b') });
    expect(before.statusCode, before.body).toBe(200);
    const items = before.json().items as SchemaDiffItem[];
    expect(statusOf(items)).toEqual({
      author: 'sourceOnly',
      bio: 'sourceOnly',
      book: 'sourceOnly',
    });
    const job = await runJob({
      kind: 'modelSync',
      spec: {
        modelId,
        target: pg('dbs_model_b'),
        items: items.map((i) => ({ type: i.type, name: i.name })),
      },
    });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const after = (
      await api('POST', `/models/${modelId}/compare`, { target: pg('dbs_model_b') })
    ).json();
    expect(statusOf(after.items)).toEqual({
      author: 'identical',
      bio: 'identical',
      book: 'identical',
    });
    // The source schema is identical to its own model too.
    const self = (
      await api('POST', `/models/${modelId}/compare`, { target: pg('dbs_model_a') })
    ).json();
    expect(statusOf(self.items)).toEqual({
      author: 'identical',
      bio: 'identical',
      book: 'identical',
    });
  });

  it('converts a model to MySQL and applies it there', async () => {
    const res = await api('POST', '/models/convert', { document: doc, engine: 'mysql' });
    const my: ModelDocument = res.json().document;
    expect(my.engine).toBe('mysql');
    const renamed = {
      ...my,
      schema: 'shop',
      entities: my.entities
        .filter((e) => e.name !== 'bio')
        .map((e) => ({ ...e, name: `dbs_model_${e.name}` })),
      relationships: my.relationships.filter(
        (r) => my.entities.find((e) => e.id === r.from)?.name === 'book',
      ),
    };
    const ddl = (await api('POST', '/models/ddl', { document: renamed })).json();
    expect(ddl.warnings).toEqual([]);
    for (const sql of ddl.statements) await run(ids.my, 'shop', sql);
    const saved = (await api('POST', '/models', { name: 'my', document: renamed })).json().model.id;
    const cmp = (
      await api('POST', `/models/${saved}/compare`, {
        target: { connectionId: ids.my, database: 'shop' },
      })
    ).json();
    const mine = cmp.items.filter((i: SchemaDiffItem) => i.name.startsWith('dbs_model_'));
    expect(statusOf(mine)).toEqual({ dbs_model_author: 'identical', dbs_model_book: 'identical' });
    // Comparing a MySQL model with PostgreSQL is refused.
    const wrong = await api('POST', `/models/${saved}/compare`, { target: pg('dbs_model_a') });
    expect(wrong.statusCode).toBe(400);
  });

  it('renders builder SQL for the connection engine', async () => {
    const query = {
      tables: [{ id: 'a', schema: 'shop', name: 'orders', x: 0, y: 0 }],
      columns: [{ table: 'a', column: 'id' }],
      limit: 5,
    };
    const pgSql = (await api('POST', `/connections/${ids.pg}/builder/sql`, { query })).json().sql;
    expect(pgSql).toBe('SELECT orders.id\nFROM shop.orders\nLIMIT 5');
    const r = await run(ids.pg, 'dbstudio', pgSql);
    expect(r.rows.length).toBe(5);
  });
});
