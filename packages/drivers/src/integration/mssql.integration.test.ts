import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TableStructure } from '@dbstudio/shared';
import { buildDesign } from '../common/design.js';
import { createMssqlDriver } from '../mssql/index.js';
import type { DesignAction, DriverSession } from '../types.js';
import { heavyAvailable, TEST_DBS } from './env.js';

const driver = createMssqlDriver();
const up = await heavyAvailable(TEST_DBS.mssql);
const path = { database: 'shop', schema: 'dbo' };

describe.skipIf(!up)('SQL Server (integration)', () => {
  let s: DriverSession;
  const exec = async (stmts: string[]) => {
    await s.beginTransaction();
    try {
      for (const q of stmts) await s.query(q);
      await s.commit();
    } catch (err) {
      await s.rollback();
      if (process.env.IT_DEBUG) console.error((err as { statement?: string }).statement);
      throw err;
    }
  };
  const design = async (action: DesignAction) => {
    const plan = buildDesign(driver, action);
    await exec(plan.statements);
    return plan;
  };
  const cleanup = async () => {
    for (const [type, name] of [
      ['trigger', 'trg_it_items'],
      ['view', 'v_it_items'],
      ['procedure', 'sp_it_items'],
      ['function', 'fn_it_double'],
      ['sequence', 'seq_it'],
      ['table', 'it_items'],
      ['table', 'it_items2'],
    ] as const)
      for (const q of driver.buildDrop({ ...path, type, name }, { ifExists: true }))
        await s.query(q).catch(() => undefined);
  };

  beforeAll(async () => {
    s = await driver.connect(TEST_DBS.mssql);
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await s?.close();
  });

  it('reports the server and lists the catalog', async () => {
    const info = await driver.getServerInfo(s);
    expect(info.version).toMatch(/^SQL Server 2022 16\./);
    expect(await driver.listDatabases(s)).toContain('shop');
    expect(await driver.listSchemas(s, 'shop')).toEqual(expect.arrayContaining(['dbo', 'sales']));
    const names = async (type: Parameters<typeof driver.listObjects>[2], schema = 'sales') =>
      (await driver.listObjects(s, { database: 'shop', schema }, type)).map((o) => o.name);
    expect(await names('table')).toEqual(['customers', 'order_items', 'orders']);
    expect(await names('view')).toEqual(['v_order_summary']);
    expect(await names('function')).toEqual(['fn_customer_lifetime_value']);
    expect(await names('procedure')).toEqual(['sp_customer_orders']);
    expect(await driver.listObjects(s, { database: 'shop', schema: 'sales' }, 'trigger')).toEqual([
      expect.objectContaining({ name: 'trg_orders_status_audit', parent: 'orders' }),
    ]);
    expect(await names('sequence', 'dbo')).toEqual(['invoice_number_seq']);
    expect(await names('synonym', 'dbo')).toEqual(['orders']);
    const big = (await driver.listObjects(s, { database: 'shop', schema: 'dbo' }, 'table')).find(
      (t) => t.name === 'big_events',
    );
    expect(big?.rowCount).toBe(1_000_000);
  });

  it('reads a table structure', async () => {
    const t = await driver.getTableStructure(s, {
      database: 'shop',
      schema: 'sales',
      name: 'orders',
    });
    expect(t.columns.map((c) => c.name)).toEqual([
      'id',
      'customer_id',
      'order_date',
      'status',
      'total',
      'notes',
      'invoice_no',
    ]);
    expect(t.columns[0]).toMatchObject({ dataType: 'int', autoIncrement: true, nullable: false });
    expect(t.columns[2]).toMatchObject({ dataType: 'datetime2', precision: 0 });
    expect(t.columns[3]).toMatchObject({
      dataType: 'varchar',
      length: 20,
      defaultValue: "'pending'",
    });
    expect(t.columns[4]).toMatchObject({
      dataType: 'decimal',
      precision: 12,
      scale: 2,
      defaultValue: '0',
    });
    expect(t.columns[5]).toMatchObject({ dataType: 'nvarchar', length: -1 });
    expect(t.primaryKey?.columns).toEqual(['id']);
    expect(t.foreignKeys).toEqual([
      expect.objectContaining({
        name: 'fk_orders_customer',
        refSchema: 'sales',
        refTable: 'customers',
        onDelete: 'CASCADE',
      }),
    ]);
    expect(t.indexes.map((i) => i.name)).toEqual(['idx_orders_date']);
    expect(t.triggers).toEqual([
      expect.objectContaining({
        name: 'trg_orders_status_audit',
        timing: 'AFTER',
        events: ['UPDATE'],
      }),
    ]);
  });

  it('returns DDL for each object type', async () => {
    const ddl = (
      type: Parameters<typeof driver.getDDL>[1]['type'],
      schema: string,
      name: string,
      parent?: string,
    ) => driver.getDDL(s, { database: 'shop', schema, type, name, parent });
    expect(await ddl('table', 'sales', 'orders')).toMatch(/^CREATE TABLE \[sales\]\.\[orders\]/);
    expect(await ddl('view', 'sales', 'v_order_summary')).toMatch(
      /CREATE VIEW sales\.v_order_summary/,
    );
    expect(await ddl('sequence', 'dbo', 'invoice_number_seq')).toMatch(/START WITH 1000/);
    expect(await ddl('synonym', 'dbo', 'orders')).toBe(
      'CREATE SYNONYM [dbo].[orders] FOR [sales].[orders];',
    );
    expect(await ddl('index', 'sales', 'idx_orders_date', 'orders')).toMatch(
      /CREATE INDEX \[idx_orders_date\]/,
    );
  });

  it('runs queries with typed values and readable errors', async () => {
    const r = await s.query(
      'SELECT CAST(1 AS INT) AS i, CAST(9007199254740993 AS BIGINT) AS b, CAST(12.5 AS DECIMAL(5,2)) AS d, ' +
        "CAST('2024-03-01 10:20:30' AS DATETIME2(0)) AS dt, CAST('2024-03-01' AS DATE) AS dd, 0x0102 AS bin, CAST(1 AS BIT) AS bit, NULL AS z",
    );
    expect(r.rows).toEqual([
      [
        1,
        '9007199254740993',
        12.5,
        '2024-03-01 10:20:30',
        '2024-03-01',
        { $binary: 'AQI=' },
        true,
        null,
      ],
    ]);
    expect(r.columns.map((c) => c.family)).toEqual([
      'number',
      'bigint',
      'number',
      'datetime',
      'date',
      'binary',
      'boolean',
      'number',
    ]);
    // SQL Server reports the line where the failing statement starts.
    await expect(s.query('SELECT 1;\nSELECT *\nFROM nowhere_table')).rejects.toMatchObject({
      code: '208',
      message: expect.stringMatching(/Invalid object name/),
      position: 11,
    });
  });

  it('streams large results and stops early', async () => {
    let rows = 0;
    for await (const ev of s.stream('SELECT id FROM dbo.big_events', [], {
      batchSize: 1000,
      queryId: 'big',
    })) {
      if (ev.kind === 'rows') {
        rows += ev.rows.length;
        if (rows >= 5000) break;
      }
    }
    expect(rows).toBeGreaterThanOrEqual(5000);
    expect(rows).toBeLessThan(20_000);
    // The session is usable again straight away.
    expect((await s.query('SELECT 2 AS n')).rows).toEqual([[2]]);
  });

  it('cancels a running query', async () => {
    const p = s.query("WAITFOR DELAY '00:00:20'", [], { queryId: 'wait' });
    await new Promise((r) => setTimeout(r, 300));
    await s.cancel('wait');
    await expect(p).rejects.toThrow(/cancel/i);
    expect((await s.query('SELECT 3 AS n')).rows).toEqual([[3]]);
  });

  it('explains with estimated and actual plans', async () => {
    const est = await s.explain('SELECT * FROM sales.orders WHERE id = 1');
    expect(JSON.stringify(est.root)).toMatch(/Clustered Index Seek/);
    const act = await s.explain('SELECT COUNT(*) FROM dbo.big_events', { analyze: true });
    const scan = JSON.stringify(act.root);
    expect(scan).toMatch(/"actualRows":1000000/);
    // EXPLAIN ANALYZE of a write is rolled back.
    await s.explain("UPDATE sales.orders SET status = 'x' WHERE id = 1", { analyze: true });
    expect((await s.query('SELECT status FROM sales.orders WHERE id = 1')).rows[0]?.[0]).not.toBe(
      'x',
    );
    expect(s.inTransaction).toBe(false);
  });

  it('tracks transactions', async () => {
    await s.beginTransaction();
    expect(s.inTransaction).toBe(true);
    await s.rollback();
    expect(s.inTransaction).toBe(false);
  });

  it('creates and alters tables with the designer', async () => {
    const table: TableStructure = {
      ...path,
      name: 'it_items',
      columns: [
        { name: 'id', dataType: 'int', nullable: false, autoIncrement: true },
        {
          name: 'title',
          dataType: 'nvarchar',
          length: 80,
          nullable: false,
          defaultValue: "N'untitled'",
          comment: 'Shown in lists',
        },
        { name: 'price', dataType: 'decimal', precision: 10, scale: 2, nullable: true },
        {
          name: 'doubled',
          dataType: 'decimal',
          nullable: true,
          generated: { expression: '[price]*(2)', stored: false },
        },
      ],
      primaryKey: { name: 'pk_it_items', columns: ['id'] },
      indexes: [
        { name: 'ix_it_title', columns: [{ name: 'title', order: 'desc' }], unique: false },
      ],
      uniques: [],
      foreignKeys: [],
      checks: [{ name: 'ck_it_price', expression: '[price]>=(0)' }],
      triggers: [],
      comment: 'Integration items',
      options: {},
    };
    await design({ kind: 'createTable', table });
    const read = await driver.getTableStructure(s, { ...path, name: 'it_items' });
    expect(read.columns.map((c) => c.name)).toEqual(['id', 'title', 'price', 'doubled']);
    expect(read.comment).toBe('Integration items');
    expect(read.columns[1]).toMatchObject({
      comment: 'Shown in lists',
      defaultValue: "N'untitled'",
    });
    expect(read.checks).toEqual([{ name: 'ck_it_price', expression: '[price]>=(0)' }]);
    expect(read.indexes[0]?.columns).toEqual([{ name: 'title', order: 'desc' }]);
    await s.query('INSERT INTO dbo.it_items (price) VALUES (5)');

    // Rename a column, change a type and default, drop a column with a default, add one.
    const after: TableStructure = {
      ...read,
      columns: [
        read.columns[0]!,
        {
          ...read.columns[1]!,
          name: 'heading',
          length: 120,
          defaultValue: "N'none'",
          comment: undefined,
        },
        // (price keeps its type: the computed column depends on it, which SQL Server refuses)
        read.columns[2]!,
        read.columns[3]!,
        { name: 'qty', dataType: 'int', nullable: false, defaultValue: '1' },
      ],
      indexes: [{ ...read.indexes[0]!, columns: [{ name: 'heading', order: 'desc' }] }],
    };
    const plan = await design({
      kind: 'alterTable',
      before: read,
      after,
      renamedColumns: { title: 'heading' },
    });
    expect(plan.statements[0]).toMatch(/sp_rename/);
    const t2 = await driver.getTableStructure(s, { ...path, name: 'it_items' });
    expect(t2.columns.map((c) => c.name)).toEqual(['id', 'heading', 'price', 'doubled', 'qty']);
    expect(t2.columns[1]).toMatchObject({ length: 120, defaultValue: "N'none'" });
    expect(t2.columns[1]!.comment).toBeUndefined();
    expect((await s.query('SELECT heading, qty FROM dbo.it_items')).rows).toEqual([
      ['untitled', 1],
    ]);

    const dropped = { ...t2, columns: t2.columns.filter((c) => c.name !== 'heading'), indexes: [] };
    await design({ kind: 'alterTable', before: t2, after: dropped });
    expect(
      (await driver.getTableStructure(s, { ...path, name: 'it_items' })).columns.map((c) => c.name),
    ).toEqual(['id', 'price', 'doubled', 'qty']);
    // Renaming a table goes through sp_rename.
    await design({ kind: 'alterTable', before: dropped, after: { ...dropped, name: 'it_items2' } });
    await design({ kind: 'alterTable', before: { ...dropped, name: 'it_items2' }, after: dropped });
  });

  it('saves views, routines, triggers and sequences and reads them back', async () => {
    await design({
      kind: 'saveView',
      view: {
        ...path,
        name: 'v_it_items',
        definition: 'SELECT id, price FROM dbo.it_items',
        checkOption: 'CASCADED',
      },
    });
    expect(await driver.getDefinition(s, { ...path, type: 'view', name: 'v_it_items' })).toEqual({
      type: 'view',
      view: {
        ...path,
        name: 'v_it_items',
        definition: 'SELECT id, price FROM dbo.it_items',
        checkOption: 'CASCADED',
      },
    });

    await design({
      kind: 'saveRoutine',
      routine: {
        ...path,
        kind: 'function',
        name: 'fn_it_double',
        params: [{ name: 'x', dataType: 'INT' }],
        returns: 'INT',
        body: 'BEGIN\n  RETURN @x * 2;\nEND',
      },
    });
    expect((await s.query('SELECT dbo.fn_it_double(21)')).rows).toEqual([[42]]);
    const fn = await driver.getDefinition(s, { ...path, type: 'function', name: 'fn_it_double' });
    expect(fn).toMatchObject({
      routine: {
        params: [{ name: 'x', dataType: 'INT' }],
        returns: 'INT',
        body: 'BEGIN\n  RETURN @x * 2;\nEND',
      },
    });

    await design({
      kind: 'saveRoutine',
      routine: {
        ...path,
        kind: 'procedure',
        name: 'sp_it_items',
        params: [
          { name: 'min', dataType: 'DECIMAL(10, 2)', defaultValue: '0' },
          { name: 'n', dataType: 'INT', mode: 'OUT' },
        ],
        body: 'SELECT @n = COUNT(*) FROM dbo.it_items WHERE price >= @min;',
      },
    });
    const sp = await driver.getDefinition(s, { ...path, type: 'procedure', name: 'sp_it_items' });
    expect(sp).toMatchObject({
      routine: {
        params: [
          { name: 'min', dataType: 'DECIMAL(10, 2)', defaultValue: '0' },
          { name: 'n', dataType: 'INT', mode: 'OUT' },
        ],
      },
    });

    await design({
      kind: 'saveTrigger',
      trigger: {
        ...path,
        name: 'trg_it_items',
        table: 'it_items',
        timing: 'AFTER',
        events: ['INSERT', 'UPDATE'],
        forEach: 'STATEMENT',
        body: 'SET NOCOUNT ON;',
      },
    });
    expect(
      await driver.getDefinition(s, { ...path, type: 'trigger', name: 'trg_it_items' }),
    ).toMatchObject({
      trigger: {
        table: 'it_items',
        timing: 'AFTER',
        events: ['INSERT', 'UPDATE'],
        body: 'SET NOCOUNT ON;',
      },
    });

    await design({
      kind: 'saveSequence',
      sequence: { ...path, name: 'seq_it', dataType: 'bigint', start: '10', increment: '5' },
    });
    const seq = await driver.getDefinition(s, { ...path, type: 'sequence', name: 'seq_it' });
    expect(seq).toMatchObject({
      sequence: { dataType: 'bigint', start: '10', increment: '5', cycle: false },
    });
    if (seq.type !== 'sequence') throw new Error('expected a sequence');
    await design({
      kind: 'saveSequence',
      sequence: { ...seq.sequence, increment: '7' },
      before: seq.sequence,
    });
    expect(
      await driver.getDefinition(s, { ...path, type: 'sequence', name: 'seq_it' }),
    ).toMatchObject({ sequence: { increment: '7' } });
  });

  it('pages, filters and edits table data', async () => {
    const page = driver.buildSelectPage({
      table: { schema: 'sales', name: 'orders' },
      filter: { kind: 'cond', column: 'status', op: 'contains', value: 'a_b%' },
      sort: [],
      offset: 0,
      limit: 5,
    });
    expect(page).toContain("LIKE N'%a\\_b\\%%' ESCAPE '\\'");
    expect((await s.query(page)).rows).toEqual([]);
    const all = driver.buildSelectPage({
      table: { schema: 'sales', name: 'orders' },
      sort: [],
      tiebreak: ['id'],
      offset: 2,
      limit: 3,
    });
    expect((await s.query(all)).rows).toHaveLength(4);
    const cols = (await driver.getTableStructure(s, { ...path, name: 'it_items' })).columns;
    await exec(
      driver.buildRowChanges(
        { schema: 'dbo', name: 'it_items' },
        [{ kind: 'insert', values: { price: 9, qty: { $default: true } } }],
        cols,
      ),
    );
    expect((await s.query('SELECT COUNT(*) FROM dbo.it_items')).rows).toEqual([[2]]);
  });

  it('manages a login, its database user and privileges', async () => {
    const name = 'dbs_it_login';
    const drop = async () => {
      await s
        .query(`EXEC [shop].sys.sp_executesql N'DROP USER IF EXISTS [${name}]'`)
        .catch(() => undefined);
      for (const q of driver.buildDrop({ type: 'user', name }, { ifExists: true }))
        await s.query(q);
    };
    await drop();
    try {
      await design({
        kind: 'saveUser',
        user: {
          name,
          password: "It's_a_pw1!",
          defaultDatabase: 'shop',
          databaseUsers: [{ database: 'shop', roles: ['db_datareader'] }],
        },
      });
      const list = await driver.listObjects(s, {}, 'user');
      expect(list.map((u) => u.name)).toContain(name);
      const got = await driver.getUser(s, { name });
      expect(got).toEqual({
        name,
        locked: false,
        defaultDatabase: 'shop',
        memberOf: [],
        databaseUsers: [{ database: 'shop', user: name, roles: ['db_datareader'] }],
      });

      const before = await driver.listPrivileges(s, { name });
      const on = { ...path, object: 'products', grantOption: false };
      const after = [
        ...before,
        { level: 'table' as const, ...on, privilege: 'INSERT' },
        { level: 'table' as const, ...on, privilege: 'SELECT', grantOption: true },
        { level: 'column' as const, ...on, column: 'price', privilege: 'UPDATE' },
        {
          level: 'schema' as const,
          database: 'shop',
          schema: 'sales',
          privilege: 'EXECUTE',
          grantOption: false,
        },
      ];
      await design({ kind: 'privileges', user: got, before, after });
      const granted = await driver.listPrivileges(s, { name });
      for (const g of after) expect(granted).toContainEqual(g);
      expect(granted).toHaveLength(after.length);

      // Losing a grant option, and losing a column grant.
      const fewer = granted
        .filter((g) => g.level !== 'column')
        .map((g) => ({ ...g, grantOption: false }));
      const plan = await design({ kind: 'privileges', user: got, before: granted, after: fewer });
      expect(plan.destructive).toBe(true);
      const left = await driver.listPrivileges(s, { name });
      expect(left).toHaveLength(fewer.length);
      for (const g of fewer) expect(left).toContainEqual(g);

      // Rename and disable; the database user keeps its own name.
      const renamed = { ...got, name: `${name}2`, locked: true };
      await design({ kind: 'saveUser', user: renamed, before: got });
      const again = await driver.getUser(s, { name: renamed.name });
      expect(again.locked).toBe(true);
      expect(again.databaseUsers).toEqual(got.databaseUsers);
      const out = await design({
        kind: 'saveUser',
        user: { ...again, name, databaseUsers: [] },
        before: again,
      });
      expect(out.destructive).toBe(true);
      expect((await driver.getUser(s, { name })).databaseUsers).toEqual([]);
      expect(await driver.getDDL(s, { type: 'user', name })).toContain(`CREATE LOGIN [${name}]`);
    } finally {
      await drop();
    }
  });
});
