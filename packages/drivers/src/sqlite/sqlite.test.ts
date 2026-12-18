import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildDesign } from '../common/design.js';
import type { DriverSession, TableStructure } from '../types.js';
import { createSqliteDriver } from './index.js';
import type { SqliteSession } from './session.js';

const driver = createSqliteDriver();
const dir = mkdtempSync(join(tmpdir(), 'dbstudio-sqlite-'));
const file = join(dir, 'shop.db');
let s: SqliteSession;

async function run(session: DriverSession, statements: string[]) {
  await session.beginTransaction();
  try {
    for (const sql of statements) await session.query(sql);
    await session.commit();
  } catch (err) {
    await session.rollback();
    throw err;
  }
}

const SCHEMA = `
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email VARCHAR(200) NOT NULL,
  name TEXT,
  CONSTRAINT uq_customers_email UNIQUE (email)
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  total NUMERIC(10,2) DEFAULT 0 CHECK (total >= 0),
  qty INTEGER NOT NULL DEFAULT 1,
  doubled INTEGER GENERATED ALWAYS AS (qty * 2) VIRTUAL,
  note TEXT,
  CONSTRAINT ck_orders_note CHECK (length(note) < 500)
);
CREATE INDEX ix_orders_customer ON orders (customer_id, total DESC);
CREATE INDEX ix_orders_note ON orders (lower(note)) WHERE note IS NOT NULL;
CREATE VIEW big_orders AS SELECT id, total FROM orders WHERE total > 100;
CREATE TRIGGER trg_orders_note BEFORE UPDATE OF note ON orders
WHEN NEW.note = ''
BEGIN
  SELECT RAISE(ABORT, 'empty note');
END;
`;

beforeAll(async () => {
  s = (await driver.connect({
    engine: 'sqlite',
    filePath: file,
    options: { createIfMissing: true },
  })) as SqliteSession;
  s.db.exec(SCHEMA);
  s.db.exec(`INSERT INTO customers (email, name) VALUES ('a@x.io', 'Ann'), ('b@x.io', 'Bob');
             INSERT INTO orders (customer_id, total, qty, note) VALUES (1, 150, 2, 'first'), (2, 20, 1, NULL);`);
});

afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('SQLite connection', () => {
  it('refuses a missing file unless asked to create it', async () => {
    await expect(
      driver.connect({ engine: 'sqlite', filePath: join(dir, 'nope.db') }),
    ).rejects.toThrow(/does not exist/);
  });

  it('requires an absolute path', async () => {
    await expect(driver.connect({ engine: 'sqlite', filePath: 'rel.db' })).rejects.toThrow(
      /absolute/,
    );
  });

  it('opens read-only connections that reject writes', async () => {
    const ro = await driver.connect({ engine: 'sqlite', filePath: file, readOnly: true });
    await expect(ro.query("INSERT INTO customers (email) VALUES ('z@x.io')")).rejects.toThrow(
      /readonly/i,
    );
    await ro.close();
  });

  it('reports server info', async () => {
    const info = await driver.getServerInfo(s);
    expect(info.engine).toBe('sqlite');
    expect(info.version).toMatch(/^SQLite 3\./);
  });
});

describe('SQLite catalog', () => {
  it('lists the main database and its objects', async () => {
    expect(await driver.listDatabases(s)).toEqual(['main']);
    const names = async (type: 'table' | 'view' | 'trigger' | 'index') =>
      (await driver.listObjects(s, { database: 'main' }, type)).map((o) => o.name);
    expect(await names('table')).toEqual(['customers', 'orders']);
    expect(await names('view')).toEqual(['big_orders']);
    expect(await names('trigger')).toEqual(['trg_orders_note']);
    expect(await names('index')).toEqual(
      expect.arrayContaining(['ix_orders_customer', 'ix_orders_note']),
    );
  });

  it('reads a table structure', async () => {
    const t = await driver.getTableStructure(s, { database: 'main', name: 'orders' });
    expect(t.columns.map((c) => c.name)).toEqual([
      'id',
      'customer_id',
      'total',
      'qty',
      'doubled',
      'note',
    ]);
    expect(t.columns[2]).toMatchObject({
      dataType: 'numeric',
      precision: 10,
      scale: 2,
      defaultValue: '0',
    });
    expect(t.columns[4]!.generated).toEqual({ expression: 'qty * 2', stored: false });
    expect(t.primaryKey?.columns).toEqual(['id']);
    expect(t.foreignKeys).toEqual([
      expect.objectContaining({
        columns: ['customer_id'],
        refTable: 'customers',
        refColumns: ['id'],
        onDelete: 'CASCADE',
      }),
    ]);
    expect(t.checks.map((c) => c.expression)).toEqual(['total >= 0', 'length(note) < 500']);
    expect(t.indexes.find((i) => i.name === 'ix_orders_customer')?.columns).toEqual([
      { name: 'customer_id', order: undefined },
      { name: 'total', order: 'desc' },
    ]);
    expect(t.indexes.find((i) => i.name === 'ix_orders_note')).toMatchObject({
      where: 'note IS NOT NULL',
      columns: [{ name: '', expression: 'lower(note)' }],
    });
    expect(t.triggers.map((x) => x.name)).toEqual(['trg_orders_note']);

    const c = await driver.getTableStructure(s, { database: 'main', name: 'customers' });
    expect(c.columns[0]).toMatchObject({ name: 'id', autoIncrement: true, nullable: false });
    expect(c.uniques).toEqual([expect.objectContaining({ name: 'uq_customers_email' })]);
  });

  it('round-trips a table through CREATE', async () => {
    const before = await driver.getTableStructure(s, { name: 'orders' });
    const copy: TableStructure = { ...before, name: 'orders_copy', triggers: [], indexes: [] };
    await run(s, driver.buildCreateTable(copy));
    const after = await driver.getTableStructure(s, { name: 'orders_copy' });
    // Foreign key names are not stored by SQLite; they are derived from the table name.
    const unnamed = (t: TableStructure) => ({
      ...t,
      foreignKeys: t.foreignKeys.map((f) => ({ ...f, name: '' })),
    });
    expect(unnamed({ ...after, name: 'orders' })).toEqual(
      unnamed({ ...before, triggers: [], indexes: [] }),
    );
    await run(s, driver.buildDrop({ type: 'table', name: 'orders_copy' }));
  });

  it('returns DDL and editable view/trigger definitions', async () => {
    expect(await driver.getDDL(s, { type: 'view', name: 'big_orders' })).toMatch(
      /^CREATE VIEW big_orders/,
    );
    const v = await driver.getDefinition(s, { type: 'view', name: 'big_orders' });
    expect(v).toMatchObject({
      type: 'view',
      view: { definition: 'SELECT id, total FROM orders WHERE total > 100' },
    });
    const t = await driver.getDefinition(s, { type: 'trigger', name: 'trg_orders_note' });
    expect(t).toMatchObject({
      type: 'trigger',
      trigger: {
        table: 'orders',
        timing: 'BEFORE',
        events: ['UPDATE'],
        updateColumns: ['note'],
        when: "NEW.note = ''",
      },
    });
  });

  it('lists columns for autocomplete', async () => {
    const cols = await driver.listColumns(s, {});
    expect(cols.find((t) => t.name === 'big_orders')).toMatchObject({ kind: 'view' });
    expect(cols.find((t) => t.name === 'customers')?.columns.map((c) => c.name)).toEqual([
      'id',
      'email',
      'name',
    ]);
  });
});

describe('SQLite queries', () => {
  it('returns typed rows, big integers and blobs', async () => {
    const r = await s.query(
      "SELECT 1 AS n, 9007199254740993 AS big, X'0102' AS b, 'x' AS t, NULL AS z",
    );
    expect(r.rows).toEqual([[1, '9007199254740993', { $binary: 'AQI=' }, 'x', null]]);
    const w = await s.query('UPDATE customers SET name = name');
    expect(w.affectedRows).toBe(2);
  });

  it('binds parameters and caps rows', async () => {
    const r = await s.query('SELECT name FROM customers WHERE id >= ? ORDER BY id', [1], {
      maxRows: 1,
    });
    expect(r.rows).toEqual([['Ann']]);
    expect(r.truncated).toBe(true);
  });

  it('streams in batches and stops when cancelled', async () => {
    const sql =
      'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n LIMIT 100000) SELECT x FROM n';
    let rows = 0;
    for await (const ev of s.stream(sql, [], { batchSize: 1000, queryId: 'q1' })) {
      if (ev.kind === 'rows') {
        rows += ev.rows.length;
        if (rows >= 3000) await s.cancel('q1');
      }
    }
    expect(rows).toBe(3000);
  });

  it('reports errors with the statement', async () => {
    await expect(s.query('SELECT * FROM nowhere')).rejects.toMatchObject({
      message: expect.stringMatching(/no such table/),
      statement: 'SELECT * FROM nowhere',
    });
  });

  it('explains a query as a plan tree', async () => {
    const plan = await s.explain('SELECT * FROM orders WHERE customer_id = 1');
    expect(plan.root.children[0]).toMatchObject({ operation: 'SEARCH', object: 'orders' });
  });

  it('tracks transactions', async () => {
    await s.beginTransaction();
    expect(s.inTransaction).toBe(true);
    await s.query("INSERT INTO customers (email) VALUES ('tx@x.io')");
    await s.rollback();
    expect(s.inTransaction).toBe(false);
    expect((await s.query("SELECT count(*) FROM customers WHERE email = 'tx@x.io'")).rows).toEqual([
      [0],
    ]);
  });

  it('builds grid edits, including column defaults', async () => {
    const cols = (await driver.getTableStructure(s, { name: 'orders' })).columns;
    const sql = driver.buildRowChanges(
      { name: 'orders' },
      [
        { kind: 'insert', values: { customer_id: 1, total: 5, qty: { $default: true } } },
        { kind: 'update', key: { id: 2 }, values: { qty: { $default: true }, note: 'x' } },
      ],
      cols,
    );
    expect(sql).toEqual([
      'INSERT INTO "orders" ("customer_id", "total") VALUES (1, 5)',
      'UPDATE "orders" SET "qty" = 1, "note" = \'x\' WHERE "id" = 2',
    ]);
    await run(s, sql);
    const page = driver.buildSelectPage({
      table: { name: 'orders' },
      sort: [],
      offset: 0,
      limit: 10,
    });
    expect((await s.query(page)).rows).toHaveLength(3);
  });
});

describe('SQLite table designer', () => {
  it('uses ALTER TABLE for simple changes', async () => {
    const before = await driver.getTableStructure(s, { name: 'customers' });
    const after = {
      ...before,
      columns: [...before.columns, { name: 'phone', dataType: 'text', nullable: true }],
    };
    const plan = buildDesign(driver, { kind: 'alterTable', before, after });
    expect(plan.statements).toEqual(['ALTER TABLE "customers" ADD COLUMN "phone" TEXT']);
    expect(plan.warnings).toEqual([]);
    await run(s, plan.statements);
  });

  it('rebuilds the table for other changes and keeps rows, indexes, triggers and references', async () => {
    const before = await driver.getTableStructure(s, { name: 'orders' });
    const after: TableStructure = {
      ...before,
      columns: before.columns.map((c) =>
        c.name === 'note' ? { ...c, dataType: 'varchar', length: 300 } : c,
      ),
      checks: before.checks.filter((c) => c.expression !== 'total >= 0'),
    };
    const plan = buildDesign(driver, { kind: 'alterTable', before, after, renamedColumns: {} });
    expect(plan.warnings).toEqual(['tableRebuilt']);
    expect(plan.statements[2]).toMatch(/^CREATE TABLE "_dbs_new_orders"/);
    await run(s, plan.statements);

    const t = await driver.getTableStructure(s, { name: 'orders' });
    expect(t.columns.find((c) => c.name === 'note')).toMatchObject({
      dataType: 'varchar',
      length: 300,
    });
    expect(t.checks).toHaveLength(1);
    expect(t.indexes.map((i) => i.name).sort()).toEqual(['ix_orders_customer', 'ix_orders_note']);
    expect(t.triggers.map((x) => x.name)).toEqual(['trg_orders_note']);
    expect((await s.query('SELECT count(*) FROM orders')).rows).toEqual([[3]]);
    // The foreign key still cascades.
    await run(s, ['DELETE FROM customers WHERE id = 2']);
    expect((await s.query('SELECT count(*) FROM orders')).rows).toEqual([[2]]);
  });

  it('saves views and triggers', async () => {
    const view = buildDesign(driver, {
      kind: 'saveView',
      view: { name: 'big_orders', definition: 'SELECT id FROM orders' },
      replace: { type: 'view', name: 'big_orders' },
    });
    expect(view.statements[0]).toBe('DROP VIEW IF EXISTS "big_orders"');
    await run(s, view.statements);
    const trigger = buildDesign(driver, {
      kind: 'saveTrigger',
      trigger: {
        name: 'trg_customers_ai',
        table: 'customers',
        timing: 'AFTER',
        events: ['INSERT'],
        forEach: 'ROW',
        body: "UPDATE customers SET name = 'new' WHERE id = NEW.id AND name IS NULL",
      },
    });
    await run(s, trigger.statements);
    await s.query("INSERT INTO customers (email) VALUES ('t@x.io')");
    expect((await s.query("SELECT name FROM customers WHERE email = 't@x.io'")).rows).toEqual([
      ['new'],
    ]);
  });

  it('renames and truncates tables', async () => {
    expect(driver.buildTruncate({ type: 'table', name: 'orders' })).toEqual([
      'DELETE FROM "orders"',
    ]);
    expect(driver.buildRename({ type: 'table', name: 'orders' }, 'o')).toEqual([
      'ALTER TABLE "orders" RENAME TO "o"',
    ]);
  });
});
