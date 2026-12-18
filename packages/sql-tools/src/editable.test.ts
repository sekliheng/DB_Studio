import { describe, expect, it } from 'vitest';
import { checkWhereFragment, simpleSelectSource } from './editable.js';

describe('checkWhereFragment', () => {
  it('accepts balanced expressions, including ";" inside strings', () => {
    expect(checkWhereFragment("a = ';' and (b > 1 or c in (select 1))")).toBeUndefined();
  });
  it('rejects separators and escaping parentheses', () => {
    expect(checkWhereFragment('1=1; drop table x')).toMatch(/;/);
    expect(checkWhereFragment('1=1) or (1=1')).toMatch(/parenthes/);
    expect(checkWhereFragment('(1=1')).toMatch(/parenthes/);
  });
});

describe('simpleSelectSource', () => {
  it('finds the table of simple selects', () => {
    expect(
      simpleSelectSource('select * from shop.Customers where id > 3 order by id;', 'postgres'),
    ).toEqual({ qualifier: 'shop', name: 'customers', columns: '*' });
    expect(
      simpleSelectSource('SELECT c.id, c.`Name` FROM `shop`.`c` AS c LIMIT 5', 'mysql'),
    ).toEqual({ qualifier: 'shop', name: 'c', columns: ['id', 'Name'] });
    expect(simpleSelectSource('select id, email from customers', 'mysql')).toEqual({
      name: 'customers',
      columns: ['id', 'email'],
      qualifier: undefined,
    });
  });
  it('rejects joins, expressions, aliases and aggregates', () => {
    for (const sql of [
      'select * from a join b on a.id = b.id',
      'select * from a, b',
      'select id + 1 from a',
      'select id as x from a',
      'select count(*) from a',
      'select distinct id from a',
      'select * from a union select * from b',
      'with x as (select 1) select * from x',
      'select * from (select 1) s',
      'update a set x = 1',
    ])
      expect(simpleSelectSource(sql, 'postgres'), sql).toBeUndefined();
  });
});
