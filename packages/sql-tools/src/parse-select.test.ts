import { describe, expect, it } from 'vitest';
import { parseSimpleSelect } from './parse-select.js';

describe('parseSimpleSelect', () => {
  it('reads tables, joins, columns, conditions, grouping, order and limit', () => {
    const q = parseSimpleSelect(
      `SELECT DISTINCT c.email, COUNT(o.id) AS orders, COUNT(DISTINCT o.status) s, o.total * 2 doubled
         FROM shop.customers c
         LEFT OUTER JOIN shop.orders AS o ON o.customer_id = c.id AND c.region = o.region
        WHERE c.country IN ('FR', 'DE') OR o.id IS NOT NULL AND c.email NOT LIKE '%@x.com'
        GROUP BY c.email HAVING COUNT(o.id) >= 2
        ORDER BY orders DESC, c.email LIMIT 10;`,
      'postgres',
    )!;
    expect(q.distinct).toBe(true);
    expect(q.tables.map((t) => [t.schema, t.name, t.alias])).toEqual([
      ['shop', 'customers', 'c'],
      ['shop', 'orders', 'o'],
    ]);
    expect(q.joins).toEqual([
      {
        id: 'j1',
        type: 'left',
        left: 't1',
        right: 't2',
        on: [
          { left: 'id', right: 'customer_id' },
          { left: 'region', right: 'region' },
        ],
      },
    ]);
    expect(q.columns).toEqual([
      { table: 't1', column: 'email' },
      { table: 't2', column: 'id', aggregate: 'count', alias: 'orders' },
      { table: 't2', column: 'status', aggregate: 'countDistinct', alias: 's' },
      { expression: 'o.total * 2', alias: 'doubled' },
    ]);
    expect(q.where.map((w) => [w.connector, w.left.column, w.op, w.right])).toEqual([
      ['AND', 'country', 'IN', "'FR', 'DE'"],
      ['OR', 'id', 'IS NOT NULL', ''],
      ['AND', 'email', 'NOT LIKE', "'%@x.com'"],
    ]);
    expect(q.having).toEqual([
      {
        left: { table: 't2', column: 'id', aggregate: 'count' },
        op: '>=',
        right: '2',
        connector: 'AND',
      },
    ]);
    expect(q.groupBy).toEqual([{ table: 't1', column: 'email' }]);
    expect(q.orderBy).toEqual([
      { alias: 'orders', dir: 'desc' },
      { table: 't1', column: 'email', dir: 'asc' },
    ]);
    expect(q.limit).toBe(10);
  });

  it('handles dialect quoting, TOP, FETCH FIRST and MySQL databases', () => {
    expect(
      parseSimpleSelect('SELECT TOP 5 [Name] FROM [sales].[Order Lines]', 'mssql'),
    ).toMatchObject({
      limit: 5,
      tables: [{ schema: 'sales', name: 'Order Lines' }],
      columns: [{ table: 't1', column: 'Name' }],
    });
    expect(parseSimpleSelect('SELECT * FROM "T" FETCH FIRST 3 ROWS ONLY', 'oracle')).toMatchObject({
      limit: 3,
      columns: [],
    });
    expect(parseSimpleSelect('SELECT * FROM `shop`.`orders`', 'mysql')!.tables[0]).toMatchObject({
      database: 'shop',
      name: 'orders',
    });
    expect(parseSimpleSelect('SELECT a.*, COUNT(*) FROM a, b', 'postgres')!.columns).toEqual([
      { table: 't1', column: '*' },
      { aggregate: 'count' },
    ]);
  });

  it('gives up on what the builder cannot show', () => {
    for (const sql of [
      'SELECT 1',
      'SELECT * FROM a UNION SELECT * FROM b',
      'WITH x AS (SELECT 1) SELECT * FROM x',
      'SELECT * FROM (SELECT 1) s',
      'SELECT * FROM a JOIN b ON a.x > b.y',
      'SELECT * FROM a WHERE x BETWEEN 1 AND 2',
      'SELECT * FROM a LIMIT 10 OFFSET 5',
      'SELECT * FROM a; SELECT 2',
      'UPDATE a SET x = 1',
    ])
      expect(parseSimpleSelect(sql, 'postgres'), sql).toBeNull();
  });
});
