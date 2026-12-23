import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import ExcelJS from 'exceljs';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobDetail } from '@dbstudio/shared';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up` (PostgreSQL and MySQL).
let app: FastifyInstance;
let cookie: string;
let userId: string;
const ids = { pg: '', my: '', lite: '' };
const sqliteDir = mkdtempSync(join(tmpdir(), 'dbstudio-jobs-sqlite-'));

const PG_SETUP = [
  'DROP TABLE IF EXISTS public.dbs_job_child',
  'DROP TABLE IF EXISTS public.dbs_job_src',
  `CREATE TABLE public.dbs_job_src (id serial PRIMARY KEY, name text NOT NULL, price numeric(10,2),
     created timestamp, active boolean, raw bytea)`,
  `INSERT INTO public.dbs_job_src (name, price, created, active, raw) VALUES
     ('Ana, "A"', 9.5, '2025-01-02 10:00:00', true, '\\xcafe'),
     ('Bo', NULL, NULL, false, NULL),
     ('Zoë', 12, '2025-03-04 05:06:07', NULL, NULL)`,
  `CREATE TABLE public.dbs_job_child (id int PRIMARY KEY, src_id int REFERENCES public.dbs_job_src(id))`,
  'INSERT INTO public.dbs_job_child VALUES (1, 1), (2, 3)',
];
const MY_CLEAN = [
  'DROP TABLE IF EXISTS shop.dbs_job_child',
  'DROP TABLE IF EXISTS shop.dbs_job_src',
  'DROP TABLE IF EXISTS shop.dbs_job_import',
];

const run = (id: string, database: string, sql: string) =>
  app.pool.run(userId, id, { database }, (s) => s.query(sql));

async function api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: { cookie },
    payload: payload as Record<string, unknown> | undefined,
  });
}

async function upload(name: string, body: Buffer | string) {
  const res = await app.inject({
    method: 'PUT',
    url: `/api/files?name=${encodeURIComponent(name)}`,
    headers: { cookie, 'content-type': 'application/octet-stream' },
    payload: Buffer.from(body),
  });
  expect(res.statusCode).toBe(201);
  return res.json().file.id as string;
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

beforeAll(async () => {
  app = await testApp({ SQLITE_DIRS: sqliteDir });
  const reg = await register(app, 'jobs@example.com');
  cookie = reg.cookie;
  userId = reg.body.user.id;
  const conn = async (name: string, engine: string, port: number, database: string) =>
    (
      await api('POST', '/connections', {
        name,
        engine,
        host: '127.0.0.1',
        port,
        database,
        username: 'dbstudio',
        password: 'dbstudio_pw',
      })
    ).json().id as string;
  ids.pg = await conn('pg', 'postgres', 15432, 'dbstudio');
  ids.my = await conn('my', 'mysql', 13306, 'shop');
  ids.lite = (
    await api('POST', '/connections', {
      name: 'lite',
      engine: 'sqlite',
      filePath: join(sqliteDir, 'copy.db'),
      advanced: { engineOptions: { createIfMissing: true } },
    })
  ).json().id;
  for (const sql of PG_SETUP) await run(ids.pg, 'dbstudio', sql);
  for (const sql of MY_CLEAN) await run(ids.my, 'shop', sql);
});

afterAll(async () => {
  for (const sql of PG_SETUP.slice(0, 2)) await run(ids.pg, 'dbstudio', sql).catch(() => undefined);
  for (const t of ['dbs_job_child', 'dbs_job_src'])
    await run(ids.pg, 'dbstudio', `DROP TABLE IF EXISTS reporting.${t}`).catch(() => undefined);
  rmSync(sqliteDir, { recursive: true, force: true });
  for (const sql of MY_CLEAN) await run(ids.my, 'shop', sql).catch(() => undefined);
  await app?.close();
});

describe('export jobs', () => {
  it('exports a table to CSV and serves the file for download', async () => {
    const job = await runJob({
      kind: 'export',
      spec: {
        connectionId: ids.pg,
        schema: 'public',
        source: {
          kind: 'tables',
          tables: [
            {
              name: 'dbs_job_src',
              columns: ['id', 'name', 'price', 'raw'],
              sort: [{ column: 'id', dir: 'asc' }],
            },
          ],
        },
        format: 'csv',
        options: { nullText: 'NULL' },
      },
    });
    expect(job.status, JSON.stringify(job.error)).toBe('succeeded');
    expect(job.done).toBe(3);
    expect(job.file?.name).toBe('dbs_job_src.csv');
    const dl = await api('GET', `/files/${job.file!.id}`);
    expect(dl.headers['content-disposition']).toContain('dbs_job_src.csv');
    expect(dl.body.split('\n').slice(0, 3)).toEqual([
      'id,name,price,raw',
      '1,"Ana, ""A""",9.50,0xcafe',
      '2,Bo,NULL,NULL',
    ]);
  });

  it('exports several tables to one workbook and a query to JSON', async () => {
    const xlsx = await runJob({
      kind: 'export',
      spec: {
        connectionId: ids.pg,
        schema: 'public',
        source: { kind: 'tables', tables: [{ name: 'dbs_job_src' }, { name: 'dbs_job_child' }] },
        format: 'xlsx',
      },
    });
    expect(xlsx.status).toBe('succeeded');
    expect(xlsx.file?.name).toBe('export.xlsx');
    expect(xlsx.items.map((i) => [i.name, i.rows])).toEqual([
      ['dbs_job_src', 3],
      ['dbs_job_child', 2],
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await api('GET', `/files/${xlsx.file!.id}`)).rawPayload as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['dbs_job_src', 'dbs_job_child']);

    const json = await runJob({
      kind: 'export',
      spec: {
        connectionId: ids.pg,
        source: {
          kind: 'query',
          sql: 'SELECT id, active FROM public.dbs_job_src ORDER BY id',
          name: 'flags',
        },
        format: 'json',
      },
    });
    expect(json.status).toBe('succeeded');
    expect(JSON.parse((await api('GET', `/files/${json.file!.id}`)).body)).toEqual([
      { id: 1, active: true },
      { id: 2, active: false },
      { id: 3, active: null },
    ]);
  });

  it('refuses to export a statement that writes', async () => {
    const res = await api('POST', '/jobs', {
      kind: 'export',
      spec: {
        connectionId: ids.pg,
        source: { kind: 'query', sql: 'DELETE FROM public.dbs_job_src' },
        format: 'csv',
      },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('import jobs', () => {
  const csv = 'code;label;amount;day\nA1;Alpha;1,5;03/04/2025\nB2;Beta;;\nC3;Gamma;2;31/12/2024\n';
  const options = { delimiter: ';', decimalComma: true, dateOrder: 'DMY' };

  it('inspects a file and imports it into a new table', async () => {
    const fileId = await upload('items.csv', csv);
    const inspect = await api('POST', '/import/inspect', { fileId, format: 'csv', options });
    expect(inspect.statusCode, inspect.body).toBe(200);
    const fields = inspect.json().fields as { name: string; detected: string }[];
    expect(fields.map((f) => f.detected)).toEqual(['varchar', 'varchar', 'decimal', 'date']);

    const spec = {
      connectionId: ids.my,
      fileId,
      fileName: 'items.csv',
      format: 'csv',
      options,
      target: {
        database: 'shop',
        table: 'dbs_job_import',
        create: {
          columns: [
            { name: 'code', dataType: 'varchar', length: 10, nullable: false },
            { name: 'label', dataType: 'varchar', length: 50, nullable: true },
            { name: 'amount', dataType: 'decimal', precision: 10, scale: 2, nullable: true },
            { name: 'day', dataType: 'date', nullable: true },
          ],
          primaryKey: ['code'],
        },
      },
      mapping: fields.map((f) => ({ source: f.name, target: f.name === 'code' ? 'code' : f.name })),
    };
    const preview = await api('POST', '/jobs/preview', { kind: 'import', spec });
    expect(preview.statusCode, preview.body).toBe(200);
    const statements = preview.json().preview.statements as string[];
    expect(statements[0]).toMatch(/^CREATE TABLE `shop`.`dbs_job_import`/);
    expect(statements[1]).toContain("('A1', 'Alpha', '1.5', '2025-04-03')");

    const job = await runJob({ kind: 'import', spec });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    expect(job.done).toBe(3);
    const rows = await run(
      ids.my,
      'shop',
      'SELECT code, amount, day FROM shop.dbs_job_import ORDER BY code',
    );
    expect(rows.rows).toEqual([
      ['A1', '1.50', '2025-04-03'],
      ['B2', null, null],
      ['C3', '2.00', '2024-12-31'],
    ]);

    // Upsert: change one row, add one; a bad row is logged and skipped.
    const second = await upload('more.csv', 'code;amount\nA1;7\nD4;8\nE5;oops\n');
    const upsert = await runJob({
      kind: 'import',
      spec: {
        connectionId: ids.my,
        fileId: second,
        format: 'csv',
        options: { delimiter: ';' },
        target: { database: 'shop', table: 'dbs_job_import' },
        mapping: [
          { source: 'code', target: 'code' },
          { source: 'amount', target: 'amount' },
        ],
        mode: 'upsert',
        continueOnError: true,
        batchSize: 10,
      },
    });
    expect(upsert.status).toBe('failed');
    expect(upsert.done).toBe(2);
    expect(upsert.failed).toBe(1);
    expect(upsert.log.find((l) => l.level === 'error')?.detail).toContain('E5');
    const after = await run(
      ids.my,
      'shop',
      'SELECT code, amount FROM shop.dbs_job_import ORDER BY code',
    );
    expect(after.rows).toEqual([
      ['A1', '7.00'],
      ['B2', null],
      ['C3', '2.00'],
      ['D4', '8.00'],
    ]);
  });

  it('asks for confirmation before replacing a table’s rows', async () => {
    const fileId = await upload('x.csv', 'code\nZ9\n');
    const spec = {
      connectionId: ids.my,
      fileId,
      format: 'csv',
      target: { database: 'shop', table: 'dbs_job_import' },
      mapping: [{ source: 'code', target: 'code' }],
      mode: 'copy',
    };
    const res = await api('POST', '/jobs', { kind: 'import', spec });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFIRMATION_REQUIRED');
    const job = await runJob({ kind: 'import', spec, confirm: true });
    expect(job.status).toBe('succeeded');
    const rows = await run(ids.my, 'shop', 'SELECT code FROM shop.dbs_job_import');
    expect(rows.rows).toEqual([['Z9']]);
  });

  it('runs an uploaded SQL script statement by statement', async () => {
    const fileId = await upload(
      'script.sql',
      "INSERT INTO shop.dbs_job_import (code) VALUES ('S1');\nINSERT INTO shop.dbs_job_import (code) VALUES ('S2');\n",
    );
    const job = await runJob({
      kind: 'import',
      spec: {
        connectionId: ids.my,
        fileId,
        format: 'sql',
        target: { database: 'shop', table: '-' },
      },
      confirm: true,
    });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    expect(job.done).toBe(2);
  });
});

describe('data transfer', () => {
  it('copies tables from PostgreSQL to MySQL with types, keys and data', async () => {
    const types = await api('POST', '/transfer/types', {
      source: { connectionId: ids.pg, schema: 'public' },
      target: { connectionId: ids.my, database: 'shop' },
      tables: ['dbs_job_src'],
    });
    expect(types.json().defaults).toMatchObject({
      integer: 'int',
      text: 'longtext',
      boolean: 'tinyint',
    });

    const spec = {
      source: { connectionId: ids.pg, schema: 'public' },
      target: { connectionId: ids.my, database: 'shop' },
      // Child first: the job orders parents before children.
      tables: [{ name: 'dbs_job_child' }, { name: 'dbs_job_src' }],
    };
    const preview = (await api('POST', '/jobs/preview', { kind: 'transfer', spec })).json().preview;
    expect(preview.statements[0]).toMatch(/CREATE TABLE `shop`.`dbs_job_src`/);
    expect(preview.statements.at(-1)).toMatch(
      /ALTER TABLE `shop`.`dbs_job_child`[\s\S]*FOREIGN KEY/,
    );

    const job = await runJob({ kind: 'transfer', spec });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    expect(job.items.map((i) => [i.name, i.rows])).toEqual([
      ['dbs_job_src', 3],
      ['dbs_job_child', 2],
    ]);
    const rows = await run(
      ids.my,
      'shop',
      'SELECT id, name, price, created, active, HEX(raw) FROM shop.dbs_job_src ORDER BY id',
    );
    expect(rows.rows[0]).toEqual([1, 'Ana, "A"', '9.50', '2025-01-02 10:00:00', 1, 'CAFE']);
    // Auto-increment continues after the copied ids.
    await run(ids.my, 'shop', "INSERT INTO shop.dbs_job_src (name) VALUES ('new')");
    const max = await run(ids.my, 'shop', "SELECT id FROM shop.dbs_job_src WHERE name = 'new'");
    expect(max.rows[0]![0]).toBe(4);

    // Running again without drop/empty fails on duplicate keys; with "empty target" it replaces rows.
    const again = await api('POST', '/jobs', {
      kind: 'transfer',
      spec: { ...spec, options: { emptyTarget: true } },
    });
    expect(again.statusCode).toBe(409);
  });

  it('copies within PostgreSQL to another schema and into SQLite', async () => {
    for (const t of ['dbs_job_child', 'dbs_job_src'])
      await run(ids.pg, 'dbstudio', `DROP TABLE IF EXISTS reporting.${t}`);
    const tables = [{ name: 'dbs_job_src' }, { name: 'dbs_job_child' }];
    const pg = await runJob({
      kind: 'transfer',
      spec: {
        source: { connectionId: ids.pg, schema: 'public' },
        target: { connectionId: ids.pg, schema: 'reporting' },
        tables,
      },
    });
    expect(pg.status, JSON.stringify(pg.log)).toBe('succeeded');
    // The serial became an identity column whose counter is past the copied ids.
    const next = await run(
      ids.pg,
      'dbstudio',
      "INSERT INTO reporting.dbs_job_src (name) VALUES ('n') RETURNING id",
    );
    expect(next.rows[0]![0]).toBe(4);

    const lite = await runJob({
      kind: 'transfer',
      spec: {
        source: { connectionId: ids.pg, schema: 'public' },
        target: { connectionId: ids.lite },
        tables,
      },
    });
    expect(lite.status, JSON.stringify(lite.log)).toBe('succeeded');
    const rows = await run(
      ids.lite,
      'main',
      'SELECT id, name, active, created FROM dbs_job_src ORDER BY id',
    );
    expect(rows.rows[0]).toEqual([1, 'Ana, "A"', 1, '2025-01-02 10:00:00']);
    const fks = await run(
      ids.lite,
      'main',
      'SELECT "table" FROM pragma_foreign_key_list(\'dbs_job_child\')',
    );
    expect(fks.rows).toEqual([['dbs_job_src']]);
  });
});

const heavy = async (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createConnection({ host: '127.0.0.1', port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
    s.setTimeout(500, () => (s.destroy(), resolve(false)));
  });
const mssqlUp = await heavy(11433);
const oracleUp = await heavy(11521);

describe.skipIf(!mssqlUp)('transfer into SQL Server', () => {
  it('creates identity tables and copies the rows', async () => {
    const id = (
      await api('POST', '/connections', {
        name: 'ms',
        engine: 'mssql',
        host: '127.0.0.1',
        port: 11433,
        database: 'shop',
        username: 'dbstudio',
        password: 'Dbstudio_pw1!',
      })
    ).json().id as string;
    for (const t of ['dbs_job_child', 'dbs_job_src'])
      await run(id, 'shop', `DROP TABLE IF EXISTS dbo.${t}`);
    const job = await runJob({
      kind: 'transfer',
      spec: {
        source: { connectionId: ids.pg, schema: 'public' },
        target: { connectionId: id, database: 'shop', schema: 'dbo' },
        tables: [{ name: 'dbs_job_src' }, { name: 'dbs_job_child' }],
      },
    });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const rows = await run(
      id,
      'shop',
      'SELECT id, name, price, active FROM dbo.dbs_job_src ORDER BY id',
    );
    expect(rows.rows.map((r) => r.slice(0, 2))).toEqual([
      [1, 'Ana, "A"'],
      [2, 'Bo'],
      [3, 'Zoë'],
    ]);
    const next = await run(
      id,
      'shop',
      "INSERT INTO dbo.dbs_job_src (name) OUTPUT inserted.id VALUES ('n')",
    );
    expect(next.rows[0]![0]).toBe(4);
    for (const t of ['dbs_job_child', 'dbs_job_src']) await run(id, 'shop', `DROP TABLE dbo.${t}`);
  });
});

describe.skipIf(!oracleUp)('transfer into Oracle', () => {
  it('creates identity tables and copies the rows', async () => {
    const id = (
      await api('POST', '/connections', {
        name: 'ora',
        engine: 'oracle',
        host: '127.0.0.1',
        port: 11521,
        database: 'FREEPDB1',
        username: 'shop',
        password: 'shop_pw',
      })
    ).json().id as string;
    for (const t of ['DBS_JOB_CHILD', 'DBS_JOB_SRC'])
      await run(id, '', `DROP TABLE ${t} PURGE`).catch(() => undefined);
    const job = await runJob({
      kind: 'transfer',
      spec: {
        source: { connectionId: ids.pg, schema: 'public' },
        target: { connectionId: id, schema: 'SHOP' },
        tables: [
          { name: 'dbs_job_src', targetName: 'DBS_JOB_SRC' },
          { name: 'dbs_job_child', targetName: 'DBS_JOB_CHILD' },
        ],
      },
    });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const rows = await run(id, '', 'SELECT "id", "name" FROM DBS_JOB_SRC ORDER BY "id"');
    expect(rows.rows).toHaveLength(3);
    for (const t of ['DBS_JOB_CHILD', 'DBS_JOB_SRC']) await run(id, '', `DROP TABLE ${t} PURGE`);
  });
});
