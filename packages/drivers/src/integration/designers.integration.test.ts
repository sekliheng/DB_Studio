import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignAction, PrivilegeGrant, RoutineDef, TableStructure } from '@dbstudio/shared';
import { buildDesign } from '../common/design.js';
import { createMysqlDriver } from '../mysql/index.js';
import { createPostgresDriver } from '../postgres/index.js';
import type { DatabaseDriver, DriverSession } from '../types.js';
import { TEST_DBS } from './env.js';

/** Designer round-trips: every builder's output must run and read back the same. */
const ENGINES = [
  { key: 'mysql', driver: createMysqlDriver('mysql'), path: { database: 'shop' } },
  { key: 'mariadb', driver: createMysqlDriver('mariadb'), path: { database: 'shop' } },
  { key: 'postgres', driver: createPostgresDriver(), path: { schema: 'public' } },
] as const;

describe.each(ENGINES)('$key designers (integration)', ({ key, driver, path }) => {
  let s: DriverSession;
  const isPg = key === 'postgres';
  const run = async (d: DatabaseDriver, action: DesignAction) => {
    const plan = buildDesign(d, action);
    for (const stmt of plan.statements) await s.query(stmt);
    return plan;
  };
  const drop = async (type: 'table' | 'view' | 'function' | 'user', name: string, extra = {}) => {
    for (const stmt of driver.buildDrop({ ...path, type, name, ...extra }, { ifExists: true }))
      await s.query(stmt).catch(() => undefined);
  };
  const userName = `dbs_it_user_${key}`;

  beforeAll(async () => {
    s = await driver.connect(TEST_DBS[key]);
    await drop('view', 'dbs_it_view');
    await drop('table', 'dbs_it_design');
    await drop('function', 'dbs_it_fn', { signature: 'integer' });
    await drop('user', userName, { host: '%' });
  });
  afterAll(async () => {
    await drop('view', 'dbs_it_view');
    await drop('table', 'dbs_it_design');
    await drop('function', 'dbs_it_fn', { signature: 'integer' });
    await drop('user', userName, { host: '%' });
    if (isPg) await s.query('DROP FUNCTION IF EXISTS public.dbs_it_trg_fn() CASCADE');
    await s?.close();
  });

  const base = (): TableStructure => ({
    ...path,
    name: 'dbs_it_design',
    columns: [
      {
        name: 'id',
        dataType: isPg ? 'integer' : 'int',
        nullable: false,
        identity: isPg ? 'byDefault' : undefined,
        autoIncrement: !isPg,
      },
      { name: 'title', dataType: 'varchar', length: 50, nullable: true },
      { name: 'qty', dataType: 'integer', nullable: false, defaultValue: '0' },
    ],
    primaryKey: { columns: ['id'] },
    indexes: [],
    foreignKeys: [],
    uniques: [],
    checks: [],
    triggers: [],
    options: {},
  });

  it('creates a table, then alters it with a minimal diff', async () => {
    await run(driver, { kind: 'createTable', table: base() });
    const before = await driver.getTableStructure(s, { ...path, name: 'dbs_it_design' });
    const after: TableStructure = {
      ...before,
      comment: 'designed',
      columns: [
        before.columns[0]!,
        { ...before.columns[1]!, name: 'heading', length: 120 },
        { ...before.columns[2]!, nullable: true },
        { name: 'note', dataType: 'text', nullable: true },
      ],
      indexes: [{ name: 'ix_dbs_it_heading', columns: [{ name: 'heading' }], unique: false }],
      checks: [{ name: 'ck_dbs_it_qty', expression: 'qty >= 0' }],
    };
    const plan = await run(driver, {
      kind: 'alterTable',
      before,
      after,
      renamedColumns: { title: 'heading' },
    });
    expect(plan.destructive).toBe(false);
    const back = await driver.getTableStructure(s, { ...path, name: 'dbs_it_design' });
    expect(back.columns.map((c) => c.name)).toEqual(['id', 'heading', 'qty', 'note']);
    expect(back.columns[1]!.length).toBe(120);
    expect(back.columns[2]!.nullable).toBe(true);
    expect(back.indexes.map((i) => i.name)).toContain('ix_dbs_it_heading');
    expect(back.checks.map((c) => c.name)).toContain('ck_dbs_it_qty');
    expect(back.comment).toBe('designed');

    // Dropping a column is destructive.
    const drop = buildDesign(driver, {
      kind: 'alterTable',
      before: back,
      after: { ...back, columns: back.columns.filter((c) => c.name !== 'note') },
    });
    expect(drop.destructive).toBe(true);
  });

  it('saves a view and reads its definition back', async () => {
    await run(driver, {
      kind: 'saveView',
      view: {
        ...path,
        name: 'dbs_it_view',
        definition: 'SELECT id, heading FROM dbs_it_design WHERE qty > 0',
      },
    });
    const def = await driver.getDefinition(s, { ...path, type: 'view', name: 'dbs_it_view' });
    if (def.type !== 'view') throw new Error('expected a view');
    expect(def.view.definition.toLowerCase()).toContain('heading');
    // Replace it in place.
    await run(driver, {
      kind: 'saveView',
      view: { ...def.view, definition: 'SELECT id, heading, qty FROM dbs_it_design' },
      replace: { ...path, type: 'view', name: 'dbs_it_view' },
    });
    const cols = await s.query(
      isPg ? 'SELECT * FROM public.dbs_it_view' : 'SELECT * FROM dbs_it_view',
    );
    expect(cols.columns.map((c) => c.name)).toEqual(['id', 'heading', 'qty']);
  });

  it('saves a function and reads it back', async () => {
    const fn: RoutineDef = {
      ...path,
      kind: 'function',
      name: 'dbs_it_fn',
      params: [{ name: 'x', dataType: isPg ? 'integer' : 'int' }],
      returns: isPg ? 'integer' : 'int',
      language: isPg ? 'sql' : undefined,
      body: isPg ? 'SELECT x * 2' : 'RETURN x * 2',
      deterministic: true,
      volatility: isPg ? 'IMMUTABLE' : undefined,
    };
    await run(driver, { kind: 'saveRoutine', routine: fn });
    const r = await s.query(
      isPg ? 'SELECT public.dbs_it_fn(21) AS v' : 'SELECT dbs_it_fn(21) AS v',
    );
    expect(Number(r.rows[0]![0])).toBe(42);
    const def = await driver.getDefinition(s, {
      ...path,
      type: 'function',
      name: 'dbs_it_fn',
      signature: isPg ? 'x integer' : undefined,
    });
    if (def.type !== 'function') throw new Error('expected a function');
    expect(
      def.routine.params.map((p) => [p.name, p.dataType.toLowerCase().replace(/\(\d+\)$/, '')]),
    ).toEqual([['x', isPg ? 'integer' : 'int']]);
    expect(def.routine.body).toContain('x * 2');
  });

  it('saves a trigger and reads it back', async () => {
    const plan = await run(driver, {
      kind: 'saveTrigger',
      trigger: {
        ...path,
        name: 'dbs_it_trg',
        table: 'dbs_it_design',
        timing: 'BEFORE',
        events: ['INSERT'],
        forEach: 'ROW',
        functionName: isPg ? 'dbs_it_trg_fn' : undefined,
        language: isPg ? 'plpgsql' : undefined,
        body: isPg
          ? 'BEGIN\n  NEW.qty := coalesce(NEW.qty, 0) + 1;\n  RETURN NEW;\nEND;'
          : 'SET NEW.qty = COALESCE(NEW.qty, 0) + 1',
      },
    });
    expect(plan.statements.length).toBeGreaterThan(0);
    await s.query(
      isPg
        ? "INSERT INTO public.dbs_it_design (heading, qty) VALUES ('a', 1)"
        : "INSERT INTO dbs_it_design (heading, qty) VALUES ('a', 1)",
    );
    const r = await s.query(
      isPg ? 'SELECT qty FROM public.dbs_it_design' : 'SELECT qty FROM dbs_it_design',
    );
    expect(Number(r.rows[0]![0])).toBe(2);
    const def = await driver.getDefinition(s, {
      ...path,
      type: 'trigger',
      name: 'dbs_it_trg',
      parent: 'dbs_it_design',
    });
    if (def.type !== 'trigger') throw new Error('expected a trigger');
    expect(def.trigger.events).toEqual(['INSERT']);
    expect(def.trigger.timing).toBe('BEFORE');
  });

  it('creates a user, grants and revokes privileges', async () => {
    const user = {
      name: userName,
      host: isPg ? undefined : '%',
      password: 'Secret_pw1',
      login: true,
    };
    await run(driver, { kind: 'saveUser', user });
    const got = await driver.getUser(s, { name: userName, host: user.host });
    expect(got.name).toBe(userName);
    expect(got.password).toBeUndefined();
    // Role membership comes back as an array (pg does not parse name[] by itself).
    if (isPg) expect(Array.isArray(got.memberOf)).toBe(true);

    const grants: PrivilegeGrant[] = [
      { level: 'table', ...path, object: 'dbs_it_design', privilege: 'SELECT', grantOption: false },
      { level: 'table', ...path, object: 'dbs_it_design', privilege: 'INSERT', grantOption: false },
    ];
    const key = { name: userName, host: user.host };
    await run(driver, { kind: 'privileges', user: key, before: [], after: grants });
    const list = await driver.listPrivileges(s, key);
    const mine = list
      .filter((g) => g.level === 'table' && g.object === 'dbs_it_design')
      .map((g) => g.privilege)
      .sort();
    expect(mine).toEqual(['INSERT', 'SELECT']);

    const plan = await run(driver, {
      kind: 'privileges',
      user: key,
      before: list,
      after: list.filter((g) => g.privilege !== 'INSERT'),
    });
    expect(plan.destructive).toBe(true);
    const again = await driver.listPrivileges(s, key);
    expect(again.filter((g) => g.object === 'dbs_it_design').map((g) => g.privilege)).toEqual([
      'SELECT',
    ]);
  });
});
