import { describe, expect, it } from 'vitest';
import { emptyBuilderQuery, type BuilderQuery } from '@dbstudio/shared';
import { mysqlDataSql } from '../mysql/dml.js';
import { pgDataSql } from '../postgres/dml.js';
import { mssqlDataSql } from '../mssql/dml.js';
import { oracleDataSql } from '../oracle/dml.js';

const q: BuilderQuery = {
  ...emptyBuilderQuery(),
  tables: [
    { id: 'o', schema: 'shop', name: 'orders', alias: 'o', x: 0, y: 0 },
    { id: 'c', schema: 'shop', name: 'customers', x: 0, y: 0 },
  ],
  joins: [
    { id: 'j', type: 'left', left: 'c', right: 'o', on: [{ left: 'id', right: 'customer_id' }] },
  ],
  columns: [
    { table: 'c', column: 'email' },
    { table: 'o', column: 'id', aggregate: 'count', alias: 'orders' },
  ],
  where: [
    { left: { table: 'c', column: 'country' }, op: 'IN', right: "'FR', 'DE'", connector: 'AND' },
    { left: { table: 'o', column: 'id' }, op: 'IS NOT NULL', right: '', connector: 'OR' },
  ],
  groupBy: [{ table: 'c', column: 'email' }],
  having: [
    {
      left: { table: 'o', column: 'id', aggregate: 'count' },
      op: '>',
      right: '2',
      connector: 'AND',
    },
  ],
  orderBy: [{ alias: 'orders', dir: 'desc' }],
  limit: 10,
};

describe('buildQuery', () => {
  it('renders joins from the first table, mirroring the join type', () => {
    expect(mysqlDataSql.buildQuery(q)).toBe(
      [
        'SELECT `c`.`email`,',
        '       COUNT(`o`.`id`) AS `orders`',
        'FROM `shop`.`orders` `o`',
        '  RIGHT JOIN `shop`.`customers` ON `customers`.`id` = `o`.`customer_id`',
        "WHERE `customers`.`country` IN ('FR', 'DE') OR `o`.`id` IS NOT NULL",
        'GROUP BY `customers`.`email`',
        'HAVING COUNT(`o`.`id`) > 2',
        'ORDER BY `orders` DESC',
        'LIMIT 10',
      ]
        .join('\n')
        .replace('`c`.`email`', '`customers`.`email`'),
    );
  });

  it('uses each engine row limit', () => {
    expect(mssqlDataSql.buildQuery(q)).toMatch(/^SELECT TOP 10 /);
    expect(oracleDataSql.buildQuery(q)).toMatch(/\nFETCH FIRST 10 ROWS ONLY$/);
    expect(pgDataSql.buildQuery({ ...q, limit: undefined })).not.toMatch(/LIMIT|FETCH/);
  });

  it('selects everything and cross joins unconnected tables', () => {
    const sql = pgDataSql.buildQuery({ ...emptyBuilderQuery(), distinct: true, tables: q.tables });
    expect(sql).toBe('SELECT DISTINCT *\nFROM shop.orders o\n  CROSS JOIN shop.customers');
  });

  it('counts rows and adds a second condition between joined tables to the join', () => {
    const sql = pgDataSql.buildQuery({
      ...emptyBuilderQuery(),
      tables: q.tables,
      joins: [
        q.joins[0]!,
        {
          id: 'k',
          type: 'inner',
          left: 'o',
          right: 'c',
          on: [{ left: 'region', right: 'region' }],
        },
      ],
      columns: [{ aggregate: 'count' }],
    });
    expect(sql).toBe(
      'SELECT COUNT(*)\nFROM shop.orders o\n  RIGHT JOIN shop.customers ON customers.id = o.customer_id AND o.region = customers.region',
    );
  });
});
