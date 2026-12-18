import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMysqlDriver } from '../mysql/index.js';
import { createPostgresDriver } from '../postgres/index.js';
import type { DatabaseDriver, DriverSession, StreamEvent } from '../types.js';
import { TEST_DBS } from './env.js';

const cases = [
  {
    name: 'postgres',
    driver: createPostgresDriver(),
    config: TEST_DBS.postgres,
    table: 'shop.big_events',
    path: { schema: 'shop' },
  },
  {
    name: 'mysql',
    driver: createMysqlDriver('mysql'),
    config: TEST_DBS.mysql,
    table: 'shop.big_events',
    path: { database: 'shop' },
  },
  {
    name: 'mariadb',
    driver: createMysqlDriver('mariadb'),
    config: TEST_DBS.mariadb,
    table: 'shop.big_events',
    path: { database: 'shop' },
  },
] as const;

async function collect(it: AsyncIterable<StreamEvent>, stopAfterRows = Infinity) {
  const events: StreamEvent[] = [];
  let rows = 0;
  for await (const e of it) {
    events.push(e);
    if (e.kind === 'rows') rows += e.rows.length;
    if (rows >= stopAfterRows) break;
  }
  return { events, rows };
}

describe.each(cases)(
  '$name: streaming, explain, columns (integration)',
  ({ driver, config, table, path }) => {
    let s: DriverSession;
    const d: DatabaseDriver = driver;
    beforeAll(async () => {
      s = await d.connect(config);
    });
    afterAll(async () => {
      await s?.close();
    });

    it('streams rows in batches with columns first and done last', async () => {
      const { events, rows } = await collect(
        s.stream(`SELECT id, event_type FROM ${table} WHERE id <= 1234 ORDER BY id`, [], {
          batchSize: 500,
        }),
      );
      expect(events[0]).toMatchObject({
        kind: 'columns',
        columns: [{ name: 'id' }, { name: 'event_type' }],
      });
      expect(
        events.filter((e) => e.kind === 'rows').map((e) => (e.kind === 'rows' ? e.rows.length : 0)),
      ).toEqual([500, 500, 234]);
      expect(rows).toBe(1234);
      expect(events.at(-1)).toMatchObject({ kind: 'done' });
    });

    it('stops a huge query early and the session stays usable', async () => {
      const started = Date.now();
      const { rows } = await collect(
        s.stream(`SELECT * FROM ${table}`, [], { batchSize: 1000 }),
        3000,
      );
      expect(rows).toBe(3000);
      expect(Date.now() - started).toBeLessThan(10_000);
      const r = await s.query('SELECT 1');
      expect(r.rows[0]?.[0]).toBeTruthy();
    });

    it('streams a statement without rows and reports affected rows', async () => {
      await s.query('CREATE TEMPORARY TABLE tmp_stream (id int)');
      const { events } = await collect(s.stream('INSERT INTO tmp_stream VALUES (1), (2), (3)'));
      expect(events).toEqual([expect.objectContaining({ kind: 'done', affectedRows: 3 })]);
      await s.query(
        'DROP TEMPORARY TABLE IF EXISTS tmp_stream'.replace(
          'TEMPORARY ',
          d.engine === 'postgres' ? '' : 'TEMPORARY ',
        ),
      );
    });

    it('explains a join into a normalized plan tree', async () => {
      const sql = `SELECT c.email, count(*) FROM shop.customers c JOIN shop.orders o ON o.customer_id = c.id GROUP BY c.email`;
      const plan = await s.explain(sql);
      const flat: string[] = [];
      const walk = (n: typeof plan.root) => {
        if (n.object) flat.push(n.object);
        n.children.forEach(walk);
      };
      walk(plan.root);
      expect(flat.join(' ')).toMatch(/customers|\bc\b/);
      expect(flat.join(' ')).toMatch(/orders|\bo\b/);
      expect(plan.raw.length).toBeGreaterThan(10);
      const analyzed = await s.explain(sql, { analyze: true });
      const hasActual = (n: typeof plan.root): boolean =>
        n.actualRows != null || n.actualTimeMs != null || n.children.some(hasActual);
      expect(hasActual(analyzed.root)).toBe(true);
    });

    it('rolls back writes run by EXPLAIN ANALYZE', async () => {
      const before = (await s.query('SELECT count(*) FROM shop.audit_log')).rows[0]?.[0];
      await s
        .explain('DELETE FROM shop.audit_log WHERE 1 = 1', { analyze: true })
        .catch(() => undefined);
      await s
        .explain("INSERT INTO shop.audit_log (table_name, row_id, action) VALUES ('x', 1, 'x')", {
          analyze: true,
        })
        .catch(() => undefined);
      expect((await s.query('SELECT count(*) FROM shop.audit_log')).rows[0]?.[0]).toBe(before);
      expect(s.inTransaction).toBe(false);
    });

    it('lists columns for autocomplete', async () => {
      const tables = await d.listColumns(s, path);
      const customers = tables.find((t) => t.name === 'customers');
      expect(customers?.columns.map((c) => c.name)).toEqual(
        expect.arrayContaining(['id', 'email']),
      );
      expect(tables.some((t) => t.kind === 'view')).toBe(true);
    });
  },
);
