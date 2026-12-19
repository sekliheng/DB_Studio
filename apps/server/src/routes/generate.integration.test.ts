import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { GeneratePlan, GeneratePreview, GenerateTable, JobDetail } from '@dbstudio/shared';
import { portOpen, register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up`; SQL Server runs when its container is up.
let app: FastifyInstance;
let cookie: string;
let userId: string;

async function api(method: 'GET' | 'POST', url: string, payload?: unknown) {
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
  for (let i = 0; i < 600; i++) {
    const job = (await api('GET', `/jobs/${id}`)).json().job as JobDetail;
    if (!['queued', 'running'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job did not finish');
}

beforeAll(async () => {
  app = await testApp();
  const reg = await register(app, 'generate@example.com');
  cookie = reg.cookie;
  userId = reg.body.user.id;
});
afterAll(() => app.close());

interface Case {
  name: string;
  up: boolean;
  conn: object;
  at: { database?: string; schema?: string };
  setup: string[];
  teardown: string[];
  count: (t: string) => string;
}

const server = { host: '127.0.0.1', username: 'dbstudio', password: 'dbstudio_pw' };
const CASES: Case[] = [
  {
    name: 'postgres',
    up: true,
    conn: { engine: 'postgres', port: 15432, database: 'dbstudio', ...server },
    at: { database: 'dbstudio', schema: 'dbs_gen' },
    setup: [
      'DROP SCHEMA IF EXISTS dbs_gen CASCADE',
      'CREATE SCHEMA dbs_gen',
      `CREATE TABLE dbs_gen.customer (id serial PRIMARY KEY, email varchar(120) NOT NULL UNIQUE,
         first_name varchar(40), last_name varchar(40), city varchar(60), active boolean,
         created_at timestamp, score numeric(5,2))`,
      `CREATE TABLE dbs_gen.orders (order_no int PRIMARY KEY, customer_id int NOT NULL
         REFERENCES dbs_gen.customer(id), status varchar(10) NOT NULL, placed date)`,
    ],
    teardown: ['DROP SCHEMA IF EXISTS dbs_gen CASCADE'],
    count: (t) => `SELECT count(*) FROM dbs_gen.${t}`,
  },
  {
    name: 'mysql',
    up: true,
    conn: { engine: 'mysql', port: 13306, database: 'shop', ...server },
    at: { database: 'shop' },
    setup: [
      'DROP TABLE IF EXISTS dbs_gen_orders',
      'DROP TABLE IF EXISTS dbs_gen_customer',
      `CREATE TABLE dbs_gen_customer (id int AUTO_INCREMENT PRIMARY KEY,
         email varchar(120) NOT NULL UNIQUE, first_name varchar(40), last_name varchar(40),
         city varchar(60), active tinyint(1), created_at datetime, score decimal(5,2))`,
      `CREATE TABLE dbs_gen_orders (order_no int PRIMARY KEY, customer_id int NOT NULL,
         status enum('new','paid','shipped') NOT NULL, placed date,
         FOREIGN KEY (customer_id) REFERENCES dbs_gen_customer(id))`,
    ],
    teardown: ['DROP TABLE IF EXISTS dbs_gen_orders', 'DROP TABLE IF EXISTS dbs_gen_customer'],
    count: (t) => `SELECT count(*) FROM dbs_gen_${t}`,
  },
  {
    name: 'mssql',
    up: await portOpen(11433),
    conn: { engine: 'mssql', port: 11433, database: 'shop', ...server, password: 'Dbstudio_pw1!' },
    at: { database: 'shop', schema: 'dbo' },
    setup: [
      'DROP TABLE IF EXISTS dbo.dbs_gen_orders',
      'DROP TABLE IF EXISTS dbo.dbs_gen_customer',
      `CREATE TABLE dbo.dbs_gen_customer (id int IDENTITY(1,1) PRIMARY KEY,
         email nvarchar(120) NOT NULL UNIQUE, first_name nvarchar(40), last_name nvarchar(40),
         city nvarchar(60), active bit, created_at datetime2, score decimal(5,2))`,
      `CREATE TABLE dbo.dbs_gen_orders (order_no int PRIMARY KEY, customer_id int NOT NULL
         REFERENCES dbo.dbs_gen_customer(id), status nvarchar(10) NOT NULL, placed date)`,
    ],
    teardown: [
      'DROP TABLE IF EXISTS dbo.dbs_gen_orders',
      'DROP TABLE IF EXISTS dbo.dbs_gen_customer',
    ],
    count: (t) => `SELECT count(*) FROM dbo.dbs_gen_${t}`,
  },
];

describe.each(CASES)('data generator: $name', (c) => {
  it.skipIf(!c.up)(
    'suggests generators and inserts related rows',
    { timeout: 120_000 },
    async () => {
      const id = (await api('POST', '/connections', { name: c.name, ...c.conn })).json()
        .id as string;
      const run = (sql: string) =>
        app.pool.run(userId, id, { database: c.at.database }, (s) => s.query(sql));
      for (const sql of c.setup) await run(sql);
      try {
        const prefix = c.name === 'postgres' ? '' : 'dbs_gen_';
        const [customer, orders] = [`${prefix}customer`, `${prefix}orders`];
        // Children listed first: the plan puts parents first.
        const plan = await api('POST', `/connections/${id}/generate/plan`, {
          ...c.at,
          tables: [orders, customer],
        });
        expect(plan.statusCode, plan.body).toBe(200);
        const p = plan.json() as GeneratePlan;
        expect(p.tables.map((t) => t.table)).toEqual([customer, orders]);
        const gen = (t: number, col: string) => p.tables[t]!.columns.find((x) => x.name === col)!;
        expect(gen(0, 'id').generator.kind).toBe('skip');
        expect(gen(0, 'email').generator).toMatchObject({ kind: 'email', unique: true });
        expect(gen(0, 'first_name').generator.kind).toBe('firstName');
        expect(gen(0, 'city').generator.kind).toBe('city');
        expect(gen(1, 'customer_id').generator).toMatchObject({
          kind: 'reference',
          refColumn: 'id',
        });
        expect(gen(1, 'order_no').generator).toMatchObject({ kind: 'sequence', unique: true });
        if (c.name === 'mysql') expect(gen(1, 'status').generator.kind).toBe('list');
        else
          gen(1, 'status').generator = { kind: 'list', values: ['new', 'paid'], weights: [3, 1] };

        const tables: GenerateTable[] = p.tables.map((t, i) => ({
          table: t.table,
          rows: i === 0 ? 300 : 1200,
          empty: false,
          columns: Object.fromEntries(t.columns.map((col) => [col.name, col.generator])),
        }));
        const spec = { connectionId: id, ...c.at, tables, batchSize: 250, seed: 42 };

        const preview = await api('POST', `/connections/${id}/generate/preview`, {
          ...spec,
          connectionId: undefined,
        });
        expect(preview.statusCode, preview.body).toBe(200);
        const pv = preview.json() as GeneratePreview;
        expect(pv.tables[0]!.rows).toHaveLength(10);
        expect(String(pv.tables[0]!.rows[0]![pv.tables[0]!.columns.indexOf('email')])).toMatch(
          /@example\.com$/,
        );

        const job = await runJob({ kind: 'generate', spec });
        expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
        expect(Number((await run(c.count('customer'))).rows[0]![0])).toBe(300);
        expect(Number((await run(c.count('orders'))).rows[0]![0])).toBe(1200);

        // Again: sequences continue after the existing keys; emptying needs confirmation.
        const again = await runJob({ kind: 'generate', spec });
        expect(again.status, JSON.stringify(again.log)).toBe('succeeded');
        expect(Number((await run(c.count('orders'))).rows[0]![0])).toBe(2400);
        const emptySpec = {
          ...spec,
          tables: spec.tables.map((t) => ({ ...t, empty: true, rows: 50 })),
        };
        const refused = await api('POST', '/jobs', { kind: 'generate', spec: emptySpec });
        expect(refused.statusCode).toBe(409);
        const emptied = await runJob({ kind: 'generate', spec: emptySpec, confirm: true });
        expect(emptied.status, JSON.stringify(emptied.log)).toBe('succeeded');
        expect(Number((await run(c.count('orders'))).rows[0]![0])).toBe(50);
      } finally {
        for (const sql of c.teardown) await run(sql).catch(() => undefined);
      }
    },
  );
});
