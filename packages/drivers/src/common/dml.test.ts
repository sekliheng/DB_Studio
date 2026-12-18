import { describe, expect, it } from 'vitest';
import type { RowChange } from '@dbstudio/shared';
import { mysqlDataSql } from '../mysql/dml.js';
import { pgDataSql } from '../postgres/dml.js';

const table = { schema: 'shop', name: 'customers' };

describe('data viewer SQL', () => {
  it('builds a filtered, sorted page with a stable tiebreak', () => {
    const sql = pgDataSql.buildSelectPage({
      table,
      filter: {
        kind: 'group',
        op: 'and',
        children: [
          { kind: 'cond', column: 'email', op: 'contains', value: "o'brien_%" },
          { kind: 'cond', column: 'id', op: 'gt', value: '10', enabled: false },
          {
            kind: 'group',
            op: 'or',
            children: [
              { kind: 'cond', column: 'country', op: 'in', values: ['FR', 'DE'] },
              { kind: 'cond', column: 'phone', op: 'isNull' },
            ],
          },
        ],
      },
      where: 'credit > 0',
      sort: [{ column: 'Last Name', dir: 'desc' }],
      tiebreak: ['id'],
      offset: 100,
      limit: 50,
    });
    expect(sql).toBe(
      `SELECT * FROM shop.customers WHERE ((email::text ILIKE '%o''brien\\_\\%%') AND ((country IN ('FR', 'DE')) OR (phone IS NULL))) AND (credit > 0) ORDER BY "Last Name" DESC, id LIMIT 51 OFFSET 100`,
    );
  });

  it('escapes MySQL backslashes and LIKE wildcards', () => {
    const sql = mysqlDataSql.buildSelectPage({
      table: { database: 'shop', name: 'customers' },
      filter: { kind: 'cond', column: 'note', op: 'startsWith', value: 'a\\b%' },
      sort: [],
      offset: 0,
      limit: 10,
    });
    expect(sql).toBe(
      "SELECT * FROM `shop`.`customers` WHERE CAST(`note` AS CHAR) LIKE 'a\\\\\\\\b\\\\%%' LIMIT 11",
    );
  });

  it('counts with the same WHERE', () => {
    expect(
      mysqlDataSql.buildCount({
        table: { database: 'shop', name: 't' },
        filter: { kind: 'cond', column: 'a', op: 'between', value: '1', value2: '5' },
      }),
    ).toBe("SELECT COUNT(*) AS n FROM `shop`.`t` WHERE `a` BETWEEN '1' AND '5'");
  });

  it('renders row changes with literals per engine', () => {
    const changes: RowChange[] = [
      { kind: 'insert', values: { name: 'x', tags: ['a', 'b,c'], blob: { $binary: 'AQI=' } } },
      { kind: 'insert', values: {} },
      {
        kind: 'update',
        key: { id: 7, code: null },
        values: { active: true, note: { $default: true } },
      },
      { kind: 'delete', key: { id: '9007199254740993' } },
    ];
    const cols = [{ name: 'tags', dataType: 'text[]', nullable: true }];
    expect(pgDataSql.buildRowChanges(table, changes, cols)).toEqual([
      `INSERT INTO shop.customers (name, tags, blob) VALUES ('x', '{"a","b,c"}', '\\x0102'::bytea)`,
      'INSERT INTO shop.customers DEFAULT VALUES',
      'UPDATE shop.customers SET active = TRUE, note = DEFAULT WHERE id = 7 AND code IS NULL',
      "DELETE FROM shop.customers WHERE id = '9007199254740993'",
    ]);
    expect(mysqlDataSql.buildRowChanges({ database: 'shop', name: 'c' }, changes)).toEqual([
      "INSERT INTO `shop`.`c` (`name`, `tags`, `blob`) VALUES ('x', '[\"a\",\"b,c\"]', X'0102')",
      'INSERT INTO `shop`.`c` () VALUES ()',
      'UPDATE `shop`.`c` SET `active` = TRUE, `note` = DEFAULT WHERE `id` = 7 AND `code` IS NULL LIMIT 1',
      "DELETE FROM `shop`.`c` WHERE `id` = '9007199254740993' LIMIT 1",
    ]);
  });

  it('refuses updates without a key', () => {
    expect(() => pgDataSql.buildRowChanges(table, [{ kind: 'delete', key: {} }])).toThrow(/key/);
  });
});
