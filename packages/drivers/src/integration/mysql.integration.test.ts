import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMysqlDriver } from '../mysql/index.js';
import type { DriverSession, TableStructure } from '../types.js';
import { DriverError } from '../common/errors.js';
import { TEST_DBS } from './env.js';

describe.each(['mysql', 'mariadb'] as const)('%s driver (integration)', (flavor) => {
  const driver = createMysqlDriver(flavor);
  const db = { database: 'shop' };
  let s: DriverSession;

  beforeAll(async () => {
    s = await driver.connect(TEST_DBS[flavor]);
  });
  afterAll(async () => {
    await s?.close();
  });

  it('reports server info', async () => {
    const info = await driver.getServerInfo(s);
    expect(info.engine).toBe(flavor);
    expect(info.version).toMatch(flavor === 'mariadb' ? /MariaDB/i : /^8\./);
    expect(info.uptimeSeconds).toBeGreaterThan(0);
    expect(info.charset).toBeTruthy();
  });

  it('lists databases and every object type', async () => {
    expect(await driver.listDatabases(s)).toEqual(expect.arrayContaining(['shop', 'hr']));
    const tables = await driver.listObjects(s, db, 'table');
    const names = tables.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['products', 'orders', 'order_items', 'big_events']),
    );
    const products = tables.find((t) => t.name === 'products')!;
    expect(products.engine).toBe('InnoDB');
    expect(products.comment).toBe('Product catalog');
    expect(products.sizeBytes).toBeGreaterThan(0);

    expect((await driver.listObjects(s, db, 'view')).map((o) => o.name)).toContain(
      'v_order_summary',
    );
    expect((await driver.listObjects(s, db, 'function')).map((o) => o.name)).toContain(
      'fn_customer_lifetime_value',
    );
    expect((await driver.listObjects(s, db, 'procedure')).map((o) => o.name)).toContain(
      'sp_customer_orders',
    );
    const triggers = await driver.listObjects(s, db, 'trigger');
    expect(triggers).toContainEqual(
      expect.objectContaining({ name: 'trg_orders_status_audit', parent: 'orders' }),
    );
    expect((await driver.listObjects(s, db, 'event')).map((o) => o.name)).toContain(
      'ev_purge_audit_log',
    );
    const indexes = await driver.listObjects(s, db, 'index');
    expect(indexes).toContainEqual(
      expect.objectContaining({ name: 'idx_products_name', parent: 'products' }),
    );
  });

  it('reads table structure', async () => {
    const t = await driver.getTableStructure(s, { ...db, name: 'products' });
    expect(t.primaryKey?.columns).toEqual(['id']);
    const col = (n: string) => t.columns.find((c) => c.name === n)!;
    expect(col('id').autoIncrement).toBe(true);
    expect(col('sku')).toMatchObject({ dataType: 'varchar', length: 32, nullable: false });
    expect(col('price')).toMatchObject({ dataType: 'decimal', precision: 10, scale: 2 });
    expect(col('stock')).toMatchObject({ unsigned: true, defaultValue: '0' });
    expect(col('status')).toMatchObject({
      enumValues: ['active', 'discontinued', 'draft'],
      defaultValue: "'active'",
    });
    expect(col('created_at').defaultValue).toMatch(/current_timestamp/i);
    expect(col('updated_at').onUpdate).toMatch(/current_timestamp/i);
    expect(t.foreignKeys).toContainEqual(
      expect.objectContaining({
        name: 'fk_products_category',
        refTable: 'categories',
        refColumns: ['id'],
        onUpdate: 'CASCADE',
      }),
    );
    expect(t.indexes).toContainEqual(
      expect.objectContaining({ name: 'uq_products_sku', unique: true }),
    );
    const catPrice = t.indexes.find((i) => i.name === 'idx_products_cat_price')!;
    expect(catPrice.columns.map((c) => c.name)).toEqual(['category_id', 'price']);
    expect(t.checks.map((c) => c.name)).toContain('chk_products_price');
    expect(t.options.engine).toBe('InnoDB');

    const items = await driver.getTableStructure(s, { ...db, name: 'order_items' });
    expect(items.primaryKey?.columns).toEqual(['order_id', 'product_id']);
    expect(items.columns.find((c) => c.name === 'line_total')!.generated).toMatchObject({
      stored: true,
    });

    const orders = await driver.getTableStructure(s, { ...db, name: 'orders' });
    expect(orders.triggers).toContainEqual(
      expect.objectContaining({
        name: 'trg_orders_status_audit',
        timing: 'AFTER',
        events: ['UPDATE'],
      }),
    );
  });

  it('returns DDL for each object type', async () => {
    expect(await driver.getDDL(s, { ...db, type: 'table', name: 'products' })).toMatch(
      /^CREATE TABLE `products`/,
    );
    expect(await driver.getDDL(s, { ...db, type: 'view', name: 'v_order_summary' })).toMatch(
      /VIEW `v_order_summary`/,
    );
    expect(
      await driver.getDDL(s, { ...db, type: 'function', name: 'fn_customer_lifetime_value' }),
    ).toMatch(/FUNCTION `fn_customer_lifetime_value`/);
    expect(
      await driver.getDDL(s, { ...db, type: 'procedure', name: 'sp_customer_orders' }),
    ).toMatch(/PROCEDURE `sp_customer_orders`/);
    expect(
      await driver.getDDL(s, { ...db, type: 'trigger', name: 'trg_orders_status_audit' }),
    ).toMatch(/TRIGGER `?trg_orders_status_audit/);
    expect(await driver.getDDL(s, { ...db, type: 'event', name: 'ev_purge_audit_log' })).toMatch(
      /EVENT `ev_purge_audit_log`/,
    );
    expect(
      await driver.getDDL(s, {
        ...db,
        type: 'index',
        name: 'idx_products_name',
        parent: 'products',
      }),
    ).toBe('CREATE INDEX `idx_products_name` ON `shop`.`products` (`name`) USING BTREE;');
  });

  it('returns JSON-safe cell values with type families', async () => {
    const r = await s.query(
      'SELECT id, price, attributes, created_at, image, CAST(123456789012345678 AS UNSIGNED) AS big FROM products WHERE attributes IS NOT NULL ORDER BY id LIMIT 1',
    );
    // MariaDB's JSON type is an alias for LONGTEXT.
    const jsonFamily = flavor === 'mysql' ? 'json' : 'string';
    expect(r.columns.map((c) => c.family)).toEqual([
      'number',
      'bigint',
      jsonFamily,
      'datetime',
      'binary',
      'bigint',
    ]);
    const [id, price, attrs, created, image, big] = r.rows[0]!;
    expect(typeof id).toBe('number');
    expect(price).toMatch(/^\d+\.\d{2}$/);
    // MariaDB's JSON is LONGTEXT, so it comes back as text.
    if (flavor === 'mysql') expect(attrs).toMatchObject({ color: expect.any(String) });
    expect(created).toMatch(/^2024-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(image).toBeNull();
    expect(big).toBe('123456789012345678');

    const bin = await s.query("SELECT X'DEADBEEF' AS b");
    expect(bin.rows[0]![0]).toEqual({ $binary: Buffer.from('deadbeef', 'hex').toString('base64') });
  });

  it('honours maxRows and reports affected rows', async () => {
    const r = await s.query('SELECT id FROM big_events ORDER BY id LIMIT 50', [], { maxRows: 10 });
    expect(r.rows).toHaveLength(10);
    expect(r.truncated).toBe(true);
    const upd = await s.query('UPDATE products SET stock = stock WHERE id <= 3');
    expect(upd.affectedRows).toBe(3);
  });

  it('raises readable errors with code and statement', async () => {
    const sql = 'SELECT * FROM no_such_table';
    const err = await s.query(sql).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DriverError);
    expect(err).toMatchObject({ code: expect.stringContaining('1146'), statement: sql });
    expect((err as Error).message).toMatch(/doesn't exist/);
  });

  it('cancels a running query', async () => {
    const started = Date.now();
    const p = s
      .query('SELECT SLEEP(10) AS slept', [], { queryId: 'sleepy' })
      .catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 300));
    await s.cancel('sleepy');
    const r = await p;
    expect(Date.now() - started).toBeLessThan(5000);
    // KILL QUERY makes SLEEP return 1 (interrupted) on MySQL, or raise an error on MariaDB.
    if (!(r instanceof Error)) expect(String((r as { rows: unknown[][] }).rows[0]![0])).toBe('1');
  });

  it('tracks transactions', async () => {
    await s.beginTransaction();
    expect(s.inTransaction).toBe(true);
    await s.query("UPDATE customers SET first_name = 'Temp' WHERE id = 1");
    await s.rollback();
    expect(s.inTransaction).toBe(false);
    const r = await s.query('SELECT first_name FROM customers WHERE id = 1');
    expect(r.rows[0]![0]).not.toBe('Temp');
  });

  it('round-trips CREATE TABLE through the DDL generator', async () => {
    const src = await driver.getTableStructure(s, { ...db, name: 'products' });
    const copy: TableStructure = {
      ...src,
      name: '_it_products_copy',
      foreignKeys: src.foreignKeys.map((f) => ({ ...f, name: `${f.name}_copy` })),
      checks: src.checks
        .filter((c) => !(flavor === 'mariadb' && c.name === 'attributes'))
        .map((c) => ({ ...c, name: `${c.name}_copy` })),
    };
    await s.query('DROP TABLE IF EXISTS `_it_products_copy`');
    try {
      for (const stmt of driver.buildCreateTable(copy)) await s.query(stmt);
      const back = await driver.getTableStructure(s, { ...db, name: '_it_products_copy' });
      const shape = (t: TableStructure) =>
        t.columns.map((c) => [
          c.name,
          c.dataType,
          c.length,
          c.precision,
          c.scale,
          c.nullable,
          c.defaultValue,
          c.unsigned,
          c.autoIncrement,
        ]);
      expect(shape(back)).toEqual(shape(src));
      expect(
        back.indexes.map((i) => [i.name, i.unique, i.columns.map((c) => [c.name, c.order])]),
      ).toEqual(
        src.indexes.map((i) => [i.name, i.unique, i.columns.map((c) => [c.name, c.order])]),
      );
      expect(back.foreignKeys.map((f) => f.name)).toEqual(copy.foreignKeys.map((f) => f.name));
      expect(back.comment).toBe(src.comment);
    } finally {
      await s.query('DROP TABLE IF EXISTS `_it_products_copy`');
    }
  });
});
