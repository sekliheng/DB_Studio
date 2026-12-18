import { describe, expect, it } from 'vitest';
import { splitStatements } from './split.js';

const sqls = (s: string) => splitStatements(s).map((x) => x.sql);

describe('splitStatements', () => {
  it('splits on semicolons and trims', () => {
    expect(sqls('select 1; select 2;\n  select 3')).toEqual(['select 1', 'select 2', 'select 3']);
  });

  it('ignores delimiters inside strings, identifiers and comments', () => {
    expect(sqls(`select ';' as a, "x;y", \`z;\`; -- c;\nselect 2 /* ; */;`)).toEqual([
      `select ';' as a, "x;y", \`z;\``,
      '-- c;\nselect 2 /* ; */',
    ]);
  });

  it('handles doubled quotes and backslash escapes', () => {
    expect(sqls(`select 'it''s;'; select 'a\\';b'; select 3`)).toEqual([
      `select 'it''s;'`,
      `select 'a\\';b'`,
      'select 3',
    ]);
  });

  it('handles postgres dollar quoting', () => {
    const fn = `create function f() returns int as $body$ begin return 1; end; $body$ language plpgsql`;
    expect(sqls(`${fn}; select f();`)).toEqual([fn, 'select f()']);
  });

  it('handles MySQL DELIMITER blocks', () => {
    const script = `DELIMITER //\ncreate procedure p() begin select 1; select 2; end//\nDELIMITER ;\nselect 3;`;
    expect(sqls(script)).toEqual([
      'create procedure p() begin select 1; select 2; end',
      'select 3',
    ]);
  });

  it('reports offsets of each statement', () => {
    const s = '  select 1;\nselect 2';
    const [a, b] = splitStatements(s);
    expect(s.slice(a!.start, a!.end)).toBe('select 1');
    expect(s.slice(b!.start, b!.end)).toBe('select 2');
  });
});
