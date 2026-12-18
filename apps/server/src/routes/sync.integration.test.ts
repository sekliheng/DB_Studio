import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { BackupInfo, JobDetail, SchemaDiffItem } from '@dbstudio/shared';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up` (PostgreSQL and MySQL).
let app: FastifyInstance;
let cookie: string;
let userId: string;
const ids = { pg: '', my: '', liteA: '', liteB: '' };
const sqliteDir = mkdtempSync(join(tmpdir(), 'dbstudio-sync-sqlite-'));
const SCHEMAS = ['dbs_sync_a', 'dbs_sync_b', 'dbs_sync_c'];

const PG_SETUP = [
  ...SCHEMAS.map((s) => `DROP SCHEMA IF EXISTS ${s} CASCADE`),
  ...SCHEMAS.map((s) => `CREATE SCHEMA ${s}`),
  // Source
  `CREATE TABLE dbs_sync_a.parent (id serial PRIMARY KEY, name text NOT NULL)`,
  `CREATE TABLE dbs_sync_a.child (id int PRIMARY KEY, parent_id int REFERENCES dbs_sync_a.parent(id),
     qty int NOT NULL DEFAULT 1, note varchar(40))`,
  `CREATE TABLE dbs_sync_a.fresh (id int PRIMARY KEY, parent_id int REFERENCES dbs_sync_a.parent(id))`,
  `CREATE VIEW dbs_sync_a.v_child AS SELECT id, qty FROM dbs_sync_a.child WHERE qty > 1`,
  `CREATE FUNCTION dbs_sync_a.f_add(a int, b int) RETURNS int LANGUAGE sql AS $$ SELECT a + b $$`,
  `CREATE SEQUENCE dbs_sync_a.s_codes START 100`,
  `INSERT INTO dbs_sync_a.parent (name) VALUES ('one'), ('two'), ('three'), ('four'), ('five')`,
  `INSERT INTO dbs_sync_a.child VALUES (1, 1, 2, 'a;b'), (2, 2, 1, NULL), (3, 3, 5, 'it''s')`,
  // Target: child lacks `note` and has an extra column, old_t only here, the view differs.
  `CREATE TABLE dbs_sync_b.parent (id serial PRIMARY KEY, name text NOT NULL)`,
  `CREATE TABLE dbs_sync_b.child (id int PRIMARY KEY, parent_id int REFERENCES dbs_sync_b.parent(id),
     qty int NOT NULL DEFAULT 1, legacy int)`,
  `CREATE TABLE dbs_sync_b.old_t (id int PRIMARY KEY)`,
  `CREATE VIEW dbs_sync_b.v_child AS SELECT id, qty FROM dbs_sync_b.child`,
  `INSERT INTO dbs_sync_b.parent (id, name) VALUES (1, 'one'), (2, 'TWO'), (3, 'three'), (9, 'nine')`,
];

const MY_CLEAN = [
  'DROP PROCEDURE IF EXISTS shop.dbs_bk_proc',
  'DROP TABLE IF EXISTS shop.dbs_bk_t',
  'DROP PROCEDURE IF EXISTS hr.dbs_bk_proc',
  'DROP TABLE IF EXISTS hr.dbs_bk_t',
];

const run = (id: string, database: string | undefined, sql: string) =>
  app.pool.run(userId, id, { database }, (s) => s.query(sql));

async function api(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) {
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

async function compare(source: object, target: object): Promise<SchemaDiffItem[]> {
  const res = await api('POST', '/sync/structure/compare', { source, target });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().items;
}

const statusOf = (items: SchemaDiffItem[]) =>
  Object.fromEntries(items.map((i) => [`${i.type}:${i.name}`, i.status]));

beforeAll(async () => {
  app = await testApp({ SQLITE_DIRS: sqliteDir });
  const reg = await register(app, 'sync@example.com');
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
  const lite = (name: string) =>
    conn({
      name,
      engine: 'sqlite',
      filePath: join(sqliteDir, `${name}.db`),
      advanced: { engineOptions: { createIfMissing: true } },
    });
  ids.liteA = await lite('a');
  ids.liteB = await lite('b');
  for (const sql of PG_SETUP) await run(ids.pg, 'dbstudio', sql);
  for (const sql of MY_CLEAN) await run(ids.my, 'shop', sql);
});

afterAll(async () => {
  for (const s of SCHEMAS)
    await run(ids.pg, 'dbstudio', `DROP SCHEMA IF EXISTS ${s} CASCADE`).catch(() => undefined);
  for (const sql of MY_CLEAN) await run(ids.my, 'shop', sql).catch(() => undefined);
  await app?.close();
  rmSync(sqliteDir, { recursive: true, force: true });
});

describe('structure sync', () => {
  it('compares two schemas', async () => {
    const s = statusOf(await compare(pg('dbs_sync_a'), pg('dbs_sync_b')));
    expect(s).toMatchObject({
      'table:parent': 'identical',
      'table:child': 'different',
      'table:fresh': 'sourceOnly',
      'table:old_t': 'targetOnly',
      'view:v_child': 'different',
      'function:f_add(a integer, b integer)': 'sourceOnly',
      'sequence:s_codes': 'sourceOnly',
    });
  });

  it('serves the DDL of one object for the diff view', async () => {
    const res = await api('POST', '/sync/structure/ddl', {
      endpoint: pg('dbs_sync_a'),
      type: 'table',
      name: 'child',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().ddl).toMatch(/CREATE TABLE[\s\S]*note/);
  });

  it('refuses engines of different families', async () => {
    const res = await api('POST', '/sync/structure/compare', {
      source: pg('dbs_sync_a'),
      target: { connectionId: ids.my, database: 'shop' },
    });
    expect(res.statusCode).toBe(422);
  });

  it('previews and deploys the differences, after which the schemas match', async () => {
    const items = (await compare(pg('dbs_sync_a'), pg('dbs_sync_b')))
      .filter((i) => i.status !== 'identical')
      .map((i) => ({ type: i.type, name: i.name }));
    const spec = { source: pg('dbs_sync_a'), target: pg('dbs_sync_b'), items };
    const preview = await api('POST', '/jobs/preview', { kind: 'structureSync', spec });
    expect(preview.statusCode, preview.body).toBe(200);
    const p = preview.json().preview;
    const sql = p.statements.join('\n');
    expect(p.confirm).toContain('destructive');
    expect(sql).toMatch(/CREATE SEQUENCE[\s\S]*CREATE TABLE dbs_sync_b\.fresh/);
    expect(sql).toContain('ADD COLUMN note');
    expect(sql).toContain('DROP COLUMN legacy');
    expect(sql).toMatch(/DROP TABLE dbs_sync_b\.old_t/);
    // Foreign keys of new tables point at the target schema.
    expect(sql).toMatch(/REFERENCES dbs_sync_b\.parent/);

    const refused = await api('POST', '/jobs', { kind: 'structureSync', spec });
    expect(refused.statusCode).toBe(409);
    const job = await runJob({ kind: 'structureSync', spec, confirm: true });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');

    const after = await compare(pg('dbs_sync_a'), pg('dbs_sync_b'));
    expect(after.filter((i) => i.status !== 'identical')).toEqual([]);
  });
});

describe('data sync', () => {
  const spec = (apply: boolean, del = true) => ({
    source: pg('dbs_sync_a'),
    target: pg('dbs_sync_b'),
    tables: [{ name: 'parent', delete: del }, { name: 'child' }],
    apply,
  });

  it('compares rows by primary key and writes a script without changing the target', async () => {
    const job = await runJob({ kind: 'dataSync', spec: spec(false) });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const [parent, child] = job.result!.dataSync!.tables;
    expect(parent).toMatchObject({ inserts: 2, updates: 1, deletes: 1, identical: 2 });
    expect(parent!.samples.find((s) => s.op === 'update')).toMatchObject({
      key: { id: 2 },
      changes: { name: ['two', 'TWO'] },
    });
    expect(child).toMatchObject({ inserts: 3, updates: 0, deletes: 0 });
    const file = await api('GET', `/files/${job.file!.id}`);
    expect(file.body).toContain(`UPDATE dbs_sync_b.parent SET name = 'two' WHERE id = 2;`);
    expect(file.body).toContain(`DELETE FROM dbs_sync_b.parent WHERE id = 9;`);
    const n = await run(ids.pg, 'dbstudio', 'SELECT count(*)::int AS n FROM dbs_sync_b.parent');
    expect(n.rows[0]![0]).toBe(4);
  });

  it('asks for confirmation before deleting, then makes the target match', async () => {
    const refused = await api('POST', '/jobs', { kind: 'dataSync', spec: spec(true) });
    expect(refused.statusCode).toBe(409);
    const job = await runJob({ kind: 'dataSync', spec: spec(true), confirm: true });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const again = await runJob({ kind: 'dataSync', spec: spec(false) });
    for (const t of again.result!.dataSync!.tables)
      expect(t).toMatchObject({ inserts: 0, updates: 0, deletes: 0 });
    const rows = await run(ids.pg, 'dbstudio', 'SELECT note FROM dbs_sync_b.child ORDER BY id');
    expect(rows.rows.map((r) => r[0])).toEqual(['a;b', null, "it's"]);
  });

  it('skips tables without a primary key on the source', async () => {
    await run(ids.pg, 'dbstudio', 'CREATE TABLE dbs_sync_a.nokey (a int)');
    await run(ids.pg, 'dbstudio', 'CREATE TABLE dbs_sync_b.nokey (a int)');
    const job = await runJob({
      kind: 'dataSync',
      spec: { source: pg('dbs_sync_a'), target: pg('dbs_sync_b'), tables: [{ name: 'nokey' }] },
    });
    expect(job.result!.dataSync!.tables[0]!.skipped).toMatch(/primary key/);
  });
});

describe('backup and restore', () => {
  let backup: BackupInfo;

  it('backs up a schema to a gzipped SQL script', async () => {
    const job = await runJob({
      kind: 'backup',
      spec: { connectionId: ids.pg, database: 'dbstudio', schema: 'dbs_sync_a', name: 'pg-a' },
    });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const list = (await api('GET', `/backups?connectionId=${ids.pg}`)).json()
      .backups as BackupInfo[];
    backup = list.find((b) => b.id === job.result!.backupId)!;
    expect(backup).toMatchObject({ name: 'pg-a', engine: 'postgres', schema: 'dbs_sync_a' });
    expect(backup.objects.find((o) => o.name === 'parent')!.rows).toBe(5);
    const file = await api('GET', `/files/${backup.fileId}`);
    const text = gunzipSync(file.rawPayload).toString('utf8');
    expect(text).toContain('-- @dbstudio:backup ');
    expect(text).not.toContain('dbs_sync_a.'); // statements are unqualified
  });

  it('restores everything into another schema', async () => {
    const job = await runJob({
      kind: 'restore',
      spec: { backupId: backup.id, target: pg('dbs_sync_c') },
    });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const diff = await compare(pg('dbs_sync_a'), pg('dbs_sync_c'));
    expect(diff.filter((i) => i.status !== 'identical')).toEqual([]);
    const n = await run(ids.pg, 'dbstudio', 'SELECT count(*)::int FROM dbs_sync_c.child');
    expect(n.rows[0]![0]).toBe(3);
    // The serial continues after the restored rows.
    await run(ids.pg, 'dbstudio', `INSERT INTO dbs_sync_c.parent (name) VALUES ('six')`);
  });

  it('restores chosen objects over existing ones after confirmation', async () => {
    await run(ids.pg, 'dbstudio', 'DELETE FROM dbs_sync_c.child');
    const spec = {
      backupId: backup.id,
      target: pg('dbs_sync_c'),
      objects: [
        { type: 'table', name: 'child' },
        { type: 'view', name: 'v_child' },
      ],
      dropExisting: true,
    };
    const preview = (await api('POST', '/jobs/preview', { kind: 'restore', spec })).json().preview;
    expect(preview.confirm).toContain('destructive');
    expect(preview.statements[0]).toMatch(/DROP VIEW IF EXISTS/);
    const job = await runJob({ kind: 'restore', spec, confirm: true });
    expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
    const n = await run(ids.pg, 'dbstudio', 'SELECT count(*)::int FROM dbs_sync_c.child');
    expect(n.rows[0]![0]).toBe(3);
  });

  it('round-trips SQLite triggers and views', async () => {
    for (const sql of [
      'CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER, log TEXT)',
      'CREATE VIEW v AS SELECT id FROM t',
      `CREATE TRIGGER tr AFTER INSERT ON t BEGIN UPDATE t SET log = 'x;y' WHERE id = NEW.id; END`,
      'INSERT INTO t (id, n) VALUES (1, 10), (2, 20)',
    ])
      await run(ids.liteA, undefined, sql);
    const b = await runJob({ kind: 'backup', spec: { connectionId: ids.liteA } });
    expect(b.status, JSON.stringify(b.log)).toBe('succeeded');
    const r = await runJob({
      kind: 'restore',
      spec: { backupId: b.result!.backupId, target: { connectionId: ids.liteB } },
    });
    expect(r.status, JSON.stringify(r.log)).toBe('succeeded');
    await run(ids.liteB, undefined, 'INSERT INTO t (id, n) VALUES (3, 30)');
    const rows = await run(ids.liteB, undefined, 'SELECT id, log FROM t ORDER BY id');
    expect(rows.rows).toEqual([
      [1, 'x;y'],
      [2, 'x;y'],
      [3, 'x;y'],
    ]);
  });

  it('round-trips MySQL stored procedures into another database', async () => {
    await run(ids.my, 'shop', 'CREATE TABLE shop.dbs_bk_t (id int PRIMARY KEY, s varchar(20))');
    await run(ids.my, 'shop', `INSERT INTO shop.dbs_bk_t VALUES (1, 'a;b'), (2, 'it''s')`);
    await run(ids.my, 'shop', 'CREATE PROCEDURE shop.dbs_bk_proc() BEGIN SELECT 1; SELECT 2; END');
    const b = await runJob({
      kind: 'backup',
      spec: {
        connectionId: ids.my,
        database: 'shop',
        objects: [
          { type: 'table', name: 'dbs_bk_t' },
          { type: 'procedure', name: 'dbs_bk_proc' },
        ],
      },
    });
    expect(b.status, JSON.stringify(b.log)).toBe('succeeded');
    const r = await runJob({
      kind: 'restore',
      spec: { backupId: b.result!.backupId, target: { connectionId: ids.my, database: 'hr' } },
    });
    expect(r.status, JSON.stringify(r.log)).toBe('succeeded');
    const rows = await run(ids.my, 'hr', 'SELECT s FROM hr.dbs_bk_t ORDER BY id');
    expect(rows.rows.map((x) => x[0])).toEqual(['a;b', "it's"]);
    const procs = await run(
      ids.my,
      'hr',
      `SHOW PROCEDURE STATUS WHERE Db = 'hr' AND Name = 'dbs_bk_proc'`,
    );
    expect(procs.rows).toHaveLength(1);
  });

  it('refuses to restore into another engine and deletes backups', async () => {
    const res = await api('POST', '/jobs/preview', {
      kind: 'restore',
      spec: { backupId: backup.id, target: { connectionId: ids.my, database: 'hr' } },
    });
    expect(res.statusCode).toBe(422);
    expect((await api('DELETE', `/backups/${backup.id}`)).statusCode).toBe(204);
    expect((await api('GET', `/backups/${backup.id}`)).statusCode).toBe(404);
    expect((await api('GET', `/files/${backup.fileId}`)).statusCode).toBe(404);
  });
});

describe('comparing a schema with itself finds no differences', () => {
  it.each([
    ['postgres shop', () => pg('shop')],
    ['mysql shop', () => ({ connectionId: ids.my, database: 'shop' })],
  ])('%s', async (_name, at) => {
    const items = await compare(at(), at());
    expect(items.length).toBeGreaterThan(3);
    expect(items.filter((i) => i.status !== 'identical')).toEqual([]);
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

/** Backup of a table with an identity column and a procedure, restored over itself. */
async function roundTrip(
  id: string,
  at: { database?: string; schema?: string },
  setup: string[],
  count: string,
  /** Inserts a row; the last statement returns its id. */
  insertNext: string[],
) {
  for (const sql of setup) await run(id, at.database, sql);
  const self = { connectionId: id, ...at };
  const same = await compare(self, self);
  expect(same.filter((i) => i.status !== 'identical')).toEqual([]);
  const objects = same
    .filter((i) => /dbs_bk_/i.test(i.name))
    .map((i) => ({ type: i.type, name: i.name }));
  expect(objects).toHaveLength(2);
  const b = await runJob({ kind: 'backup', spec: { connectionId: id, ...at, objects } });
  expect(b.status, JSON.stringify(b.log)).toBe('succeeded');
  const r = await runJob({
    kind: 'restore',
    spec: { backupId: b.result!.backupId, target: self, dropExisting: true },
    confirm: true,
  });
  expect(r.status, JSON.stringify(r.log)).toBe('succeeded');
  expect(Number((await run(id, at.database, count)).rows[0]![0])).toBe(2);
  // The identity continues after the restored rows.
  let last;
  for (const sql of insertNext) last = await run(id, at.database, sql);
  expect(Number(last!.rows[0]![0])).toBe(3);
}

describe.skipIf(!mssqlUp)('SQL Server backup and restore', () => {
  it('round-trips a table and a procedure', { timeout: 120_000 }, async () => {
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
    try {
      await roundTrip(
        id,
        { database: 'shop', schema: 'dbo' },
        [
          'DROP PROCEDURE IF EXISTS dbo.dbs_bk_proc',
          'DROP TABLE IF EXISTS dbo.dbs_bk_t',
          'CREATE TABLE dbo.dbs_bk_t (id int IDENTITY(1,1) PRIMARY KEY, s nvarchar(20))',
          "INSERT INTO dbo.dbs_bk_t (s) VALUES (N'a;b'), (N'it''s')",
          'CREATE PROCEDURE dbo.dbs_bk_proc AS BEGIN SELECT 1; SELECT 2; END',
        ],
        'SELECT count(*) FROM dbo.dbs_bk_t',
        ["INSERT INTO dbo.dbs_bk_t (s) OUTPUT inserted.id VALUES (N'n')"],
      );
    } finally {
      await run(id, 'shop', 'DROP PROCEDURE IF EXISTS dbo.dbs_bk_proc').catch(() => undefined);
      await run(id, 'shop', 'DROP TABLE IF EXISTS dbo.dbs_bk_t').catch(() => undefined);
    }
  });
});

describe.skipIf(!oracleUp)('Oracle backup and restore', () => {
  it('round-trips a table and a procedure', { timeout: 240_000 }, async () => {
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
    try {
      await roundTrip(
        id,
        { schema: 'SHOP' },
        [
          'DROP PROCEDURE IF EXISTS DBS_BK_PROC',
          'DROP TABLE IF EXISTS DBS_BK_T PURGE',
          'CREATE TABLE DBS_BK_T (ID NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, S VARCHAR2(20))',
          "INSERT INTO DBS_BK_T (S) VALUES ('a;b')",
          "INSERT INTO DBS_BK_T (S) VALUES ('it''s')",
          'CREATE PROCEDURE DBS_BK_PROC AS BEGIN NULL; NULL; END;',
        ],
        'SELECT count(*) FROM DBS_BK_T',
        ["INSERT INTO DBS_BK_T (S) VALUES ('n')", 'SELECT MAX(ID) FROM DBS_BK_T'],
      );
    } finally {
      await run(id, undefined, 'DROP PROCEDURE IF EXISTS DBS_BK_PROC').catch(() => undefined);
      await run(id, undefined, 'DROP TABLE IF EXISTS DBS_BK_T PURGE').catch(() => undefined);
    }
  });
});
