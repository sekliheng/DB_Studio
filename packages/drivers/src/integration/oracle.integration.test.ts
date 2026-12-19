import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TableStructure } from '@dbstudio/shared';
import { buildDesign } from '../common/design.js';
import { createOracleDriver } from '../oracle/index.js';
import type { DesignAction, DriverSession } from '../types.js';
import { heavyAvailable, TEST_DBS } from './env.js';

const driver = createOracleDriver();
const up = await heavyAvailable(TEST_DBS.oracle);
const path = { schema: 'SHOP' };

describe.skipIf(!up)('Oracle (integration)', () => {
  let s: DriverSession;
  // Oracle DDL commits by itself; the designer runs statements one by one.
  const design = async (action: DesignAction) => {
    const plan = buildDesign(driver, action);
    for (const q of plan.statements) await s.query(q);
    return plan;
  };
  const cleanup = async () => {
    for (const [type, name] of [
      ['trigger', 'TRG_IT_ITEMS'],
      ['view', 'V_IT_ITEMS'],
      ['procedure', 'SP_IT_ITEMS'],
      ['function', 'FN_IT_DOUBLE'],
      ['function', 'FN_IT_BROKEN'],
      ['sequence', 'SEQ_IT'],
      ['table', 'IT_ITEMS'],
    ] as const)
      for (const q of driver.buildDrop({ ...path, type, name }, { ifExists: true }))
        await s.query(q).catch(() => undefined);
  };

  beforeAll(async () => {
    s = await driver.connect(TEST_DBS.oracle);
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await s?.close();
  });

  it('reports the server and lists the catalog', async () => {
    const info = await driver.getServerInfo(s);
    expect(info.version).toMatch(/^Oracle .*23/);
    expect(info.currentUser).toBe('SHOP');
    expect(await driver.listSchemas(s)).toContain('SHOP');
    const names = async (type: Parameters<typeof driver.listObjects>[2]) =>
      (await driver.listObjects(s, path, type)).map((o) => o.name);
    expect(await names('table')).toEqual(
      expect.arrayContaining([
        'CATEGORIES',
        'CUSTOMERS',
        'ORDERS',
        'ORDER_ITEMS',
        'PRODUCTS',
        'BIG_EVENTS',
      ]),
    );
    expect(await names('view')).toEqual(['V_ORDER_SUMMARY']);
    expect(await names('function')).toEqual(['FN_ORDER_ITEM_COUNT']);
    expect(await names('package')).toEqual(['SHOP_PKG']);
    expect(await names('sequence')).toContain('INVOICE_NUMBER_SEQ');
    expect(await names('synonym')).toEqual(['ORDER_SUMMARY']);
    expect(await driver.listObjects(s, path, 'trigger')).toEqual([
      expect.objectContaining({ name: 'TRG_ORDERS_STATUS_AUDIT', parent: 'ORDERS' }),
    ]);
    expect(await names('index')).toEqual(
      expect.arrayContaining(['IDX_ORDERS_DATE', 'IDX_PRODUCTS_NAME']),
    );
  });

  it('reads table structures', async () => {
    const o = await driver.getTableStructure(s, { ...path, name: 'ORDERS' });
    expect(o.columns.map((c) => c.name)).toEqual([
      'ID',
      'CUSTOMER_ID',
      'ORDER_DATE',
      'STATUS',
      'TOTAL',
      'NOTES',
      'INVOICE_NO',
    ]);
    expect(o.columns[0]).toMatchObject({
      autoIncrement: true,
      identity: 'byDefault',
      nullable: false,
    });
    expect(o.columns[3]).toMatchObject({
      dataType: 'varchar2',
      length: 20,
      defaultValue: "'pending'",
    });
    expect(o.columns[4]).toMatchObject({ dataType: 'number', precision: 12, scale: 2 });
    expect(o.foreignKeys).toEqual([
      expect.objectContaining({
        name: 'FK_ORDERS_CUSTOMER',
        refTable: 'CUSTOMERS',
        refColumns: ['ID'],
        onDelete: 'CASCADE',
      }),
    ]);
    expect(o.indexes.map((i) => i.name)).toEqual(['IDX_ORDERS_DATE']);
    // System NOT NULL checks are hidden; real checks stay.
    expect(o.checks).toEqual([]);
    const items = await driver.getTableStructure(s, { ...path, name: 'ORDER_ITEMS' });
    expect(items.primaryKey).toEqual({
      name: 'PK_ORDER_ITEMS',
      columns: ['ORDER_ID', 'PRODUCT_ID'],
    });
    expect(items.columns.find((c) => c.name === 'LINE_TOTAL')?.generated).toEqual({
      expression: '"QUANTITY"*"UNIT_PRICE"',
      stored: false,
    });
    expect(items.checks).toEqual([{ name: 'CHK_ITEMS_QTY', expression: 'quantity > 0' }]);
    const p = await driver.getTableStructure(s, { ...path, name: 'PRODUCTS' });
    expect(p.indexes.find((i) => i.name === 'IDX_PRODUCTS_NAME')?.columns).toEqual([
      { name: '', expression: 'UPPER("NAME")' },
    ]);
    expect(p.uniques.map((u) => u.name)).toEqual(['UQ_PRODUCTS_SKU']);
  });

  it('returns DDL from DBMS_METADATA', async () => {
    expect(await driver.getDDL(s, { ...path, type: 'table', name: 'ORDERS' })).toMatch(
      /CREATE TABLE "SHOP"\."ORDERS"/,
    );
    expect(await driver.getDDL(s, { ...path, type: 'package', name: 'SHOP_PKG' })).toMatch(
      /PACKAGE BODY/,
    );
    expect(
      await driver.getDDL(s, { ...path, type: 'sequence', name: 'INVOICE_NUMBER_SEQ' }),
    ).toMatch(/CREATE SEQUENCE/);
  });

  it('runs queries with exact numbers, dates and readable errors', async () => {
    const r = await s.query(
      "SELECT 1 AS i, 12345678901234567890 AS big, 12.5 AS d, DATE '2024-03-01' AS dt, HEXTORAW('0102') AS bin, NULL AS z FROM dual",
    );
    expect(r.rows).toEqual([
      [1, '12345678901234567890', 12.5, '2024-03-01 00:00:00', { $binary: 'AQI=' }, null],
    ]);
    // A trailing semicolon is accepted, as in other tools.
    expect((await s.query('SELECT 2 FROM dual;')).rows).toEqual([[2]]);
    await expect(s.query('SELECT * FROM nowhere_table')).rejects.toMatchObject({
      code: 'ORA-00942',
      position: 15,
    });
  });

  it('streams, stops early and cancels', async () => {
    let rows = 0;
    for await (const ev of s.stream('SELECT id FROM big_events', [], { batchSize: 1000 })) {
      if (ev.kind === 'rows') {
        rows += ev.rows.length;
        if (rows >= 5000) break;
      }
    }
    expect(rows).toBe(5000);
    const p = s.query('SELECT COUNT(*) FROM big_events a, big_events b', [], { queryId: 'slow' });
    await new Promise((r) => setTimeout(r, 500));
    await s.cancel('slow');
    await expect(p).rejects.toThrow(/ORA-01013|cancel/i);
    expect((await s.query('SELECT 3 FROM dual')).rows).toEqual([[3]]);
  });

  it('explains plans', async () => {
    const plan = await s.explain('SELECT * FROM orders WHERE id = 1');
    expect(plan.root.operation).toBe('SELECT STATEMENT');
    expect(JSON.stringify(plan.root)).toMatch(/INDEX UNIQUE SCAN/);
  });

  it('auto-commits outside transactions and rolls back inside one', async () => {
    await s.beginTransaction();
    await s.query("UPDATE orders SET notes = 'tx-test' WHERE id = 1");
    expect(s.inTransaction).toBe(true);
    await s.rollback();
    expect((await s.query("SELECT COUNT(*) FROM orders WHERE notes = 'tx-test'")).rows).toEqual([
      [0],
    ]);
  });

  it('creates and alters tables with the designer', async () => {
    const table: TableStructure = {
      ...path,
      name: 'IT_ITEMS',
      columns: [
        {
          name: 'ID',
          dataType: 'number',
          nullable: false,
          autoIncrement: true,
          identity: 'byDefault',
        },
        {
          name: 'TITLE',
          dataType: 'varchar2',
          length: 80,
          nullable: false,
          defaultValue: "'untitled'",
          comment: 'Shown in lists',
        },
        { name: 'PRICE', dataType: 'number', precision: 10, scale: 2, nullable: true },
      ],
      primaryKey: { name: 'PK_IT_ITEMS', columns: ['ID'] },
      indexes: [{ name: 'IX_IT_TITLE', columns: [{ name: 'TITLE' }], unique: false }],
      uniques: [],
      foreignKeys: [],
      checks: [{ name: 'CK_IT_PRICE', expression: 'PRICE >= 0' }],
      triggers: [],
      comment: 'Integration items',
      options: {},
    };
    await design({ kind: 'createTable', table });
    const read = await driver.getTableStructure(s, { ...path, name: 'IT_ITEMS' });
    expect(read.comment).toBe('Integration items');
    expect(read.columns[1]).toMatchObject({
      length: 80,
      defaultValue: "'untitled'",
      comment: 'Shown in lists',
    });
    expect(read.checks).toEqual([{ name: 'CK_IT_PRICE', expression: 'PRICE >= 0' }]);
    await s.query('INSERT INTO it_items (price) VALUES (5)');

    const after: TableStructure = {
      ...read,
      columns: [
        read.columns[0]!,
        {
          ...read.columns[1]!,
          name: 'HEADING',
          length: 120,
          nullable: true,
          defaultValue: undefined,
        },
        { ...read.columns[2]!, precision: 12 },
        {
          name: 'QTY',
          dataType: 'number',
          precision: 5,
          scale: 0,
          nullable: false,
          defaultValue: '1',
        },
      ],
      indexes: [{ ...read.indexes[0]!, columns: [{ name: 'HEADING' }] }],
    };
    await design({ kind: 'alterTable', before: read, after, renamedColumns: { TITLE: 'HEADING' } });
    const t2 = await driver.getTableStructure(s, { ...path, name: 'IT_ITEMS' });
    expect(t2.columns.map((c) => c.name)).toEqual(['ID', 'HEADING', 'PRICE', 'QTY']);
    expect(t2.columns[1]).toMatchObject({ length: 120, nullable: true });
    expect(t2.columns[1]!.defaultValue).toBeUndefined();
    expect(t2.columns[2]).toMatchObject({ precision: 12 });
    expect((await s.query('SELECT heading, qty FROM it_items')).rows).toEqual([['untitled', 1]]);
  });

  it('saves views, routines, triggers and sequences', async () => {
    await design({
      kind: 'saveView',
      view: { ...path, name: 'V_IT_ITEMS', definition: 'SELECT id, price FROM it_items' },
    });
    expect(
      await driver.getDefinition(s, { ...path, type: 'view', name: 'V_IT_ITEMS' }),
    ).toMatchObject({
      view: { definition: 'SELECT id, price FROM it_items' },
    });

    await design({
      kind: 'saveRoutine',
      routine: {
        ...path,
        kind: 'function',
        name: 'FN_IT_DOUBLE',
        params: [{ name: 'p_x', dataType: 'NUMBER' }],
        returns: 'NUMBER',
        body: 'BEGIN\n  RETURN p_x * 2;\nEND;',
      },
    });
    expect((await s.query('SELECT fn_it_double(21) FROM dual')).rows).toEqual([[42]]);
    expect(
      await driver.getDefinition(s, { ...path, type: 'function', name: 'FN_IT_DOUBLE' }),
    ).toMatchObject({
      routine: {
        params: [{ name: 'p_x', dataType: 'NUMBER' }],
        returns: 'NUMBER',
        body: 'BEGIN\n  RETURN p_x * 2;\nEND;',
      },
    });
    await expect(
      design({
        kind: 'saveRoutine',
        routine: {
          ...path,
          kind: 'function',
          name: 'FN_IT_BROKEN',
          params: [],
          returns: 'NUMBER',
          body: 'BEGIN\n  RETURN nope;\nEND;',
        },
      }),
    ).rejects.toThrow(/compilation errors:[\s\S]*line 3/);

    await design({
      kind: 'saveRoutine',
      routine: {
        ...path,
        kind: 'procedure',
        name: 'SP_IT_ITEMS',
        params: [
          { name: 'p_min', dataType: 'NUMBER', defaultValue: '0' },
          { name: 'p_n', dataType: 'NUMBER', mode: 'OUT' },
        ],
        body: 'BEGIN\n  SELECT COUNT(*) INTO p_n FROM it_items WHERE price >= p_min;\nEND;',
      },
    });
    expect(
      await driver.getDefinition(s, { ...path, type: 'procedure', name: 'SP_IT_ITEMS' }),
    ).toMatchObject({
      routine: {
        params: [
          { name: 'p_min', dataType: 'NUMBER', defaultValue: '0' },
          { name: 'p_n', dataType: 'NUMBER', mode: 'OUT' },
        ],
      },
    });

    await design({
      kind: 'saveTrigger',
      trigger: {
        ...path,
        name: 'TRG_IT_ITEMS',
        table: 'IT_ITEMS',
        timing: 'BEFORE',
        events: ['INSERT', 'UPDATE'],
        updateColumns: ['PRICE'],
        forEach: 'ROW',
        when: 'NEW.price < 0',
        body: ':NEW.price := 0;',
      },
    });
    expect(
      await driver.getDefinition(s, { ...path, type: 'trigger', name: 'TRG_IT_ITEMS' }),
    ).toMatchObject({
      trigger: {
        table: 'IT_ITEMS',
        timing: 'BEFORE',
        events: ['INSERT', 'UPDATE'],
        updateColumns: ['PRICE'],
        forEach: 'ROW',
        when: 'NEW.price < 0',
      },
    });
    await s.query('INSERT INTO it_items (price) VALUES (-3)');
    expect((await s.query('SELECT MIN(price) FROM it_items')).rows).toEqual([[0]]);

    await design({
      kind: 'saveSequence',
      sequence: { ...path, name: 'SEQ_IT', start: '10', increment: '5' },
    });
    const seq = await driver.getDefinition(s, { ...path, type: 'sequence', name: 'SEQ_IT' });
    expect(seq).toMatchObject({ sequence: { start: '10', increment: '5', cycle: false } });
    if (seq.type !== 'sequence') throw new Error('expected a sequence');
    await design({
      kind: 'saveSequence',
      sequence: { ...seq.sequence, increment: '7' },
      before: seq.sequence,
    });
    expect(
      await driver.getDefinition(s, { ...path, type: 'sequence', name: 'SEQ_IT' }),
    ).toMatchObject({ sequence: { increment: '7' } });
  });

  it('pages, filters case-insensitively and edits data', async () => {
    const q = driver.buildSelectPage({
      table: { ...path, name: 'ORDERS' },
      filter: { kind: 'cond', column: 'STATUS', op: 'contains', value: 'PEND' },
      sort: [],
      tiebreak: ['ID'],
      offset: 0,
      limit: 3,
    });
    expect(q).toContain(`UPPER(TO_CHAR("STATUS")) LIKE UPPER('%PEND%') ESCAPE '\\'`);
    const rows = (await s.query(q)).rows;
    expect(rows.length).toBeGreaterThan(0);
    const cols = (await driver.getTableStructure(s, { ...path, name: 'IT_ITEMS' })).columns;
    for (const stmt of driver.buildRowChanges(
      { ...path, name: 'IT_ITEMS' },
      [
        { kind: 'insert', values: {} },
        { kind: 'insert', values: { PRICE: 9, QTY: { $default: true } } },
      ],
      cols,
    ))
      await s.query(stmt);
    expect((await s.query('SELECT COUNT(*) FROM it_items')).rows).toEqual([[4]]);
  });

  it('manages a user, a role and privileges', async () => {
    const name = 'DBS_IT_USER';
    const role = 'DBS_IT_ROLE';
    const drop = async () => {
      for (const ref of [
        { type: 'user' as const, name },
        { type: 'role' as const, name: role },
      ])
        // A missing role is still ORA-01924 without DROP ANY ROLE.
        for (const q of driver.buildDrop(ref, { ifExists: true }))
          await s.query(q).catch(() => undefined);
    };
    await drop();
    try {
      await design({ kind: 'saveUser', user: { name: role, login: false } });
      await design({
        kind: 'saveUser',
        user: {
          name,
          password: 'It_pw_1',
          quota: '10M',
          defaultTablespace: 'USERS',
          memberOf: [role],
        },
      });
      expect((await driver.listObjects(s, {}, 'user')).map((u) => u.name)).toContain(name);
      expect((await driver.listObjects(s, {}, 'role')).map((u) => u.name)).toContain(role);
      expect((await driver.getUser(s, { name: role })).login).toBe(false);
      const got = await driver.getUser(s, { name });
      expect(got).toMatchObject({ login: true, locked: false, quota: '10M', memberOf: [role] });

      const on = { schema: 'SHOP', object: 'PRODUCTS', grantOption: false };
      const after = [
        { level: 'server' as const, privilege: 'CREATE SESSION', grantOption: true },
        { level: 'table' as const, ...on, privilege: 'SELECT', grantOption: true },
        { level: 'table' as const, ...on, privilege: 'INSERT' },
        { level: 'column' as const, ...on, column: 'PRICE', privilege: 'UPDATE' },
        { level: 'column' as const, ...on, column: 'STOCK', privilege: 'UPDATE' },
      ];
      await design({ kind: 'privileges', user: { name }, before: [], after });
      const granted = await driver.listPrivileges(s, { name });
      expect(granted).toHaveLength(after.length);
      for (const g of after) expect(granted).toContainEqual(g);

      // One column goes, the other stays; the grant options are taken back.
      const fewer = granted
        .filter((g) => g.column !== 'PRICE')
        .map((g) => ({ ...g, grantOption: false }));
      await design({ kind: 'privileges', user: { name }, before: granted, after: fewer });
      const left = await driver.listPrivileges(s, { name });
      expect(left).toHaveLength(fewer.length);
      for (const g of fewer) expect(left).toContainEqual(g);

      await design({
        kind: 'saveUser',
        user: { ...got, locked: true, quota: undefined, memberOf: [] },
        before: got,
      });
      const locked = await driver.getUser(s, { name });
      expect(locked).toMatchObject({ locked: true, memberOf: [] });
      expect(locked.quota).toBeUndefined();
      expect(await driver.getDDL(s, { type: 'user', name })).toContain(`CREATE USER "${name}"`);
    } finally {
      await drop();
    }
    expect((await driver.listObjects(s, {}, 'user')).map((u) => u.name)).not.toContain(name);
    expect((await driver.listObjects(s, {}, 'role')).map((u) => u.name)).not.toContain(role);
  });
});
