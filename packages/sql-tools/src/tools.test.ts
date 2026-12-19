import { describe, expect, it } from 'vitest';
import {
  bindParameters,
  classifyStatement,
  completionContext,
  findParameters,
  formatSQL,
  minifySQL,
  statementAt,
  toggleLineComments,
  uppercaseKeywords,
} from './index.js';

describe('classifyStatement', () => {
  it('detects reads, writes, ddl and transactions', () => {
    expect(classifyStatement('select 1').kind).toBe('select');
    expect(classifyStatement('/* hi */ SHOW TABLES', 'mysql').kind).toBe('select');
    expect(classifyStatement('insert into t values (1)').kind).toBe('write');
    expect(
      classifyStatement('with x as (delete from t returning id) select * from x', 'postgres').kind,
    ).toBe('write');
    expect(classifyStatement('with x as (select 1) select * from x', 'postgres').kind).toBe(
      'select',
    );
    expect(classifyStatement('select * into t2 from t', 'postgres').kind).toBe('write');
    expect(classifyStatement('create table t (id int)').kind).toBe('ddl');
    expect(classifyStatement('begin').kind).toBe('transaction');
    expect(classifyStatement('with x as (select 1) select * from x').kind).toBe('select');
    expect(
      classifyStatement('with x as (select 1) delete from t where id in (select * from x)').kind,
    ).toBe('write');
  });
  it('flags destructive statements', () => {
    expect(classifyStatement('DROP TABLE t').destructive).toBe('drop');
    expect(classifyStatement('truncate t').destructive).toBe('truncate');
    expect(classifyStatement('delete from t').destructive).toBe('deleteWithoutWhere');
    expect(classifyStatement('delete from t where id = 1').destructive).toBeUndefined();
    expect(classifyStatement('update t set a = (select 1 where true)').destructive).toBe(
      'updateWithoutWhere',
    );
    expect(classifyStatement("update t set a = 'where'").destructive).toBe('updateWithoutWhere');
    expect(classifyStatement('alter table t drop column c').destructive).toBe('drop');
  });
  it('knows which statements return rows', () => {
    expect(classifyStatement('insert into t values (1) returning id').returnsRows).toBe(true);
    expect(classifyStatement('update t set a = 1 where id = 1').returnsRows).toBe(false);
  });
});

describe('parameters', () => {
  it('finds named and positional placeholders outside strings and casts', () => {
    const sql = "select * from t where a = :id and b = ? and c = ':no' and d::text = :id -- :x";
    expect(findParameters(sql, 'postgres').map((p) => [p.name, p.positions.length])).toEqual([
      ['id', 2],
      ['1', 1],
    ]);
  });
  it('binds literals with escaping', () => {
    expect(
      bindParameters(
        'select :a, :b, :c',
        {
          a: { kind: 'text', value: "O'Hara" },
          b: { kind: 'null' },
          c: { kind: 'raw', value: '42' },
        },
        'postgres',
      ),
    ).toBe("select 'O''Hara', NULL, 42");
    expect(bindParameters('select ?', { 1: { kind: 'text', value: 'a\\b' } }, 'mysql')).toBe(
      "select 'a\\\\b'",
    );
  });
});

describe('formatting', () => {
  it('formats per dialect', () => {
    expect(formatSQL('select a,b from t where x=1', 'postgres')).toBe(
      'SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  x = 1',
    );
  });
  it('minifies without touching strings', () => {
    expect(minifySQL("select  a ,  'x  y'\n from t -- c\n where b >= 1")).toBe(
      "select a,'x  y' from t where b>=1",
    );
  });
  it('uppercases keywords only', () => {
    expect(uppercaseKeywords("select name from users where note = 'select'")).toBe(
      "SELECT name FROM users WHERE note = 'select'",
    );
  });
  it('toggles line comments', () => {
    expect(toggleLineComments('a\n  b')).toBe('-- a\n  -- b');
    expect(toggleLineComments('-- a\n  -- b')).toBe('a\n  b');
  });
});

describe('completionContext', () => {
  const ctx = (s: string, d: 'postgres' | 'mysql' = 'postgres') =>
    completionContext(s.replace('|', ''), s.indexOf('|'), d);
  it('suggests tables after FROM and JOIN', () => {
    expect(ctx('select * from cu|')).toEqual({ kind: 'table', prefix: 'cu' });
    expect(ctx('select * from a join |')).toEqual({ kind: 'table', prefix: '' });
    expect(ctx('select * from shop.|')).toEqual({ kind: 'table', schema: 'shop', prefix: '' });
    expect(ctx('select * from a, |')).toEqual({ kind: 'table', prefix: '' });
  });
  it('resolves aliases for member access', () => {
    const c = ctx('select o.| from shop.orders o join customers as c on c.id = o.customer_id');
    expect(c.kind).toBe('member');
    if (c.kind === 'member') {
      expect(c.qualifier).toBe('o');
      expect(c.tables).toEqual([
        { schema: 'shop', name: 'orders', alias: 'o' },
        { schema: undefined, name: 'customers', alias: 'c' },
      ]);
    }
  });
  it('returns none inside strings', () => {
    expect(ctx("select 'abc|'")).toEqual({ kind: 'none' });
  });
  it('limits scope to the current statement', () => {
    const c = ctx('select * from a;\nselect | from b');
    expect(c.kind === 'general' && c.tables.map((t) => t.name)).toEqual(['b']);
  });
});

describe('statementAt', () => {
  it('finds the statement under the cursor', () => {
    const s = 'select 1;\nselect 2;\n\n';
    expect(statementAt(s, 3)?.sql).toBe('select 1');
    expect(statementAt(s, 9)?.sql).toBe('select 1'); // right after the semicolon
    expect(statementAt(s, 14)?.sql).toBe('select 2');
    expect(statementAt(s, s.length)?.sql).toBe('select 2');
  });
});
