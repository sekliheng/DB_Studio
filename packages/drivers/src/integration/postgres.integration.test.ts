import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresDriver } from '../postgres/index.js';
import type { DriverSession, TableStructure } from '../types.js';
import { DriverError } from '../common/errors.js';
import { TEST_DBS } from './env.js';

describe('postgres driver (integration)', () => {
  const driver = createPostgresDriver();
  const shop = { database: 'dbstudio', schema: 'shop' };
  let s: DriverSession;

  beforeAll(async () => {
    s = await driver.connect(TEST_DBS.postgres);
  });
  afterAll(async () => {
    await s?.close();
  });

  it('reports server info', async () => {
    const info = await driver.getServerInfo(s);
    expect(info.versionNumber).toMatch(/^16\./);
    expect(info.charset).toBe('UTF8');
    expect(info.currentUser).toBe('dbstudio');
  });

  it('lists databases, schemas and objects', async () => {
    expect(await driver.listDatabases(s)).toContain('dbstudio');
    expect(await driver.listSchemas(s)).toEqual(
      expect.arrayContaining(['public', 'shop', 'reporting']),
    );
    const tables = await driver.listObjects(s, shop, 'table');
    expect(tables.map((t) => t.name)).toEqual([
      'audit_log',
      'big_events',
      'categories',
      'customers',
      'order_items',
      'orders',
      'products',
      'seed_done',
    ]);
    const big = tables.find((t) => t.name === 'big_events')!;
    expect(big.rowCount).toBeGreaterThan(900_000);
    expect(big.engine).toBe('unlogged');
    expect(tables.find((t) => t.name === 'products')!.comment).toBe('Product catalog');

    expect((await driver.listObjects(s, shop, 'view')).map((o) => o.name)).toEqual([
      'v_order_summary',
    ]);
    expect(
      (await driver.listObjects(s, { ...shop, schema: 'reporting' }, 'materializedView')).map(
        (o) => o.name,
      ),
    ).toEqual(['mv_monthly_revenue']);
    expect((await driver.listObjects(s, shop, 'sequence')).map((o) => o.name)).toContain(
      'invoice_number_seq',
    );
    const fns = await driver.listObjects(s, shop, 'function');
    expect(fns).toContainEqual(
      expect.objectContaining({
        name: 'fn_customer_lifetime_value',
        signature: 'p_customer_id integer',
      }),
    );
    expect((await driver.listObjects(s, shop, 'procedure')).map((o) => o.name)).toEqual([
      'sp_cancel_stale_orders',
    ]);
    expect(await driver.listObjects(s, shop, 'trigger')).toContainEqual(
      expect.objectContaining({ name: 'trg_orders_status_audit', parent: 'orders' }),
    );
    expect(await driver.listObjects(s, shop, 'index')).toContainEqual(
      expect.objectContaining({ name: 'idx_products_attributes', engine: 'gin' }),
    );
    expect((await driver.listObjects(s, {}, 'user')).map((u) => u.name)).toContain('dbstudio');
  });

  it('reads table structure', async () => {
    const t = await driver.getTableStructure(s, { ...shop, name: 'products' });
    const col = (n: string) => t.columns.find((c) => c.name === n)!;
    expect(t.primaryKey?.columns).toEqual(['id']);
    expect(col('id')).toMatchObject({ autoIncrement: true, identity: 'byDefault' });
    expect(col('sku')).toMatchObject({
      dataType: 'character varying',
      length: 32,
      nullable: false,
    });
    expect(col('price')).toMatchObject({ dataType: 'numeric', precision: 10, scale: 2 });
    expect(col('tags')).toMatchObject({ dataType: 'text[]', defaultValue: "'{}'::text[]" });
    expect(col('sku').comment).toBe('Stock keeping unit');
    expect(t.uniques).toContainEqual(
      expect.objectContaining({ name: 'uq_products_sku', columns: [{ name: 'sku' }] }),
    );
    expect(t.checks).toContainEqual({
      name: 'chk_products_price',
      expression: 'price >= 0::numeric',
    });
    expect(t.foreignKeys).toContainEqual(
      expect.objectContaining({
        name: 'fk_products_category',
        onUpdate: 'CASCADE',
        onDelete: 'NO ACTION',
      }),
    );
    const lowerName = t.indexes.find((i) => i.name === 'idx_products_name')!;
    expect(lowerName.columns[0]).toMatchObject({ expression: 'lower(name::text)' });
    expect(t.indexes.find((i) => i.name === 'idx_products_cat_price')!.columns).toEqual([
      { name: 'category_id', order: 'asc' },
      { name: 'price', order: 'desc' },
    ]);
    expect(t.triggers).toContainEqual(
      expect.objectContaining({ name: 'trg_products_touch', timing: 'BEFORE', events: ['UPDATE'] }),
    );

    const orders = await driver.getTableStructure(s, { ...shop, name: 'orders' });
    expect(orders.columns.find((c) => c.name === 'status')!.enumValues).toEqual([
      'pending',
      'paid',
      'shipped',
      'cancelled',
    ]);
    expect(orders.indexes.find((i) => i.name === 'idx_orders_pending')!.where).toBe(
      "status = 'pending'::shop.order_status",
    );
    const items = await driver.getTableStructure(s, { ...shop, name: 'order_items' });
    expect(items.columns.find((c) => c.name === 'line_total')!.generated?.stored).toBe(true);
  });

  it('returns DDL for each object type', async () => {
    const table = await driver.getDDL(s, { ...shop, type: 'table', name: 'products' });
    expect(table).toMatch(/^CREATE TABLE shop\.products \(/);
    expect(table).toContain('id integer GENERATED BY DEFAULT AS IDENTITY NOT NULL');
    expect(table).toContain('CONSTRAINT uq_products_sku UNIQUE (sku)');
    expect(table).toContain(
      'CREATE INDEX idx_products_attributes ON shop.products USING gin (attributes);',
    );
    expect(table).toContain("COMMENT ON COLUMN shop.products.sku IS 'Stock keeping unit';");
    expect(table).toContain('CREATE TRIGGER trg_products_touch BEFORE UPDATE ON shop.products');
    expect(await driver.getDDL(s, { ...shop, type: 'table', name: 'big_events' })).toMatch(
      /^CREATE UNLOGGED TABLE/,
    );
    expect(await driver.getDDL(s, { ...shop, type: 'view', name: 'v_order_summary' })).toMatch(
      /^CREATE OR REPLACE VIEW shop\.v_order_summary AS\n/,
    );
    expect(
      await driver.getDDL(s, {
        database: 'dbstudio',
        schema: 'reporting',
        type: 'materializedView',
        name: 'mv_monthly_revenue',
      }),
    ).toMatch(/^CREATE MATERIALIZED VIEW/);
    expect(
      await driver.getDDL(s, {
        ...shop,
        type: 'function',
        name: 'fn_customer_lifetime_value',
        signature: 'p_customer_id integer',
      }),
    ).toMatch(
      /CREATE OR REPLACE FUNCTION shop\.fn_customer_lifetime_value\(p_customer_id integer\)/,
    );
    expect(
      await driver.getDDL(s, { ...shop, type: 'procedure', name: 'sp_cancel_stale_orders' }),
    ).toMatch(/CREATE OR REPLACE PROCEDURE/);
    expect(
      await driver.getDDL(s, {
        ...shop,
        type: 'trigger',
        name: 'trg_orders_status_audit',
        parent: 'orders',
      }),
    ).toMatch(/^CREATE TRIGGER trg_orders_status_audit AFTER UPDATE/);
    expect(
      await driver.getDDL(s, { ...shop, type: 'sequence', name: 'invoice_number_seq' }),
    ).toContain('START WITH 1000');
    expect(await driver.getDDL(s, { ...shop, type: 'index', name: 'idx_orders_pending' })).toMatch(
      /WHERE \(status = 'pending'::shop\.order_status\)/,
    );
    expect(await driver.getDDL(s, { type: 'user', name: 'dbstudio' })).toMatch(
      /^CREATE ROLE dbstudio WITH LOGIN SUPERUSER/,
    );
  });

  it('returns JSON-safe cell values with type families', async () => {
    const r = await s.query(
      `SELECT id, price, attributes, created_at, tags, image, 9007199254740993::bigint AS big, '2024-02-29'::date AS d, true AS b
       FROM shop.products WHERE attributes IS NOT NULL ORDER BY id LIMIT 1`,
    );
    expect(r.columns.map((c) => c.family)).toEqual([
      'number',
      'bigint',
      'json',
      'datetime',
      'other',
      'binary',
      'bigint',
      'date',
      'boolean',
    ]);
    expect(r.columns[3]!.dataType).toBe('timestamp with time zone');
    const [id, price, attrs, created, tags, image, big, d, b] = r.rows[0]!;
    expect(id).toBe(3);
    expect(price).toMatch(/^\d+\.\d{2}$/);
    expect(attrs).toMatchObject({ color: expect.any(String) });
    expect(created).toMatch(/^2024-01-04 00:00:00\+00$/);
    expect(Array.isArray(tags)).toBe(true);
    expect(image).toBeNull();
    expect(big).toBe('9007199254740993');
    expect(d).toBe('2024-02-29');
    expect(b).toBe(true);
    const bin = await s.query("SELECT '\\xdeadbeef'::bytea AS b");
    expect(bin.rows[0]![0]).toEqual({ $binary: Buffer.from('deadbeef', 'hex').toString('base64') });
  });

  it('raises readable errors with code, statement and position', async () => {
    const sql = 'SELECT nope FROM shop.products';
    const err = await s.query(sql).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DriverError);
    expect(err).toMatchObject({ code: '42703', statement: sql, position: 8 });
    expect((err as Error).message).toMatch(/column "nope" does not exist/);
  });

  it('cancels a running query', async () => {
    const started = Date.now();
    const p = s.query('SELECT pg_sleep(10)', [], { queryId: 'sleepy' }).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 300));
    await s.cancel('sleepy');
    const err = await p;
    expect(err).toMatchObject({ code: '57014' });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('tracks transactions, including failed ones', async () => {
    await s.beginTransaction();
    expect(s.inTransaction).toBe(true);
    await s.query('SELECT 1/0').catch(() => undefined);
    expect(s.inTransaction).toBe(true);
    await s.rollback();
    expect(s.inTransaction).toBe(false);
  });

  it('round-trips CREATE TABLE through the DDL generator', async () => {
    const src = await driver.getTableStructure(s, { ...shop, name: 'products' });
    const rename = (n: string) => `${n}_copy`;
    const copy: TableStructure = {
      ...src,
      schema: 'public',
      name: '_it_products_copy',
      primaryKey: src.primaryKey && {
        ...src.primaryKey,
        name: rename(src.primaryKey.name ?? 'pk'),
      },
      uniques: src.uniques.map((u) => ({ ...u, name: rename(u.name) })),
      checks: src.checks.map((c) => ({ ...c, name: rename(c.name) })),
      foreignKeys: src.foreignKeys.map((f) => ({ ...f, name: rename(f.name), refSchema: 'shop' })),
      indexes: src.indexes.map((i) => ({ ...i, name: rename(i.name) })),
      triggers: [],
    };
    await s.query('DROP TABLE IF EXISTS public._it_products_copy');
    try {
      await s.beginTransaction();
      for (const stmt of driver.buildCreateTable(copy)) await s.query(stmt);
      await s.commit();
      const back = await driver.getTableStructure(s, {
        database: 'dbstudio',
        schema: 'public',
        name: '_it_products_copy',
      });
      const shape = (t: TableStructure) =>
        t.columns.map((c) => [
          c.name,
          c.dataType,
          c.length,
          c.precision,
          c.scale,
          c.nullable,
          c.defaultValue,
          c.identity,
          c.comment,
        ]);
      expect(shape(back)).toEqual(shape(src));
      expect(back.indexes.map((i) => [i.method, i.unique, i.columns])).toEqual(
        src.indexes.map((i) => [i.method, i.unique, i.columns]),
      );
      expect(back.checks.map((c) => c.expression)).toEqual(src.checks.map((c) => c.expression));
      expect(back.comment).toBe(src.comment);
    } finally {
      if (s.inTransaction) await s.rollback();
      await s.query('DROP TABLE IF EXISTS public._it_products_copy');
    }
  });
});
