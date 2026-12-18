import { describe, expect, it } from 'vitest';
import { splitStatements } from './split.js';
import { scriptStatement } from './script.js';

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

describe('engine-specific splitting', () => {
  const split = (s: string, d: Parameters<typeof splitStatements>[1]) =>
    splitStatements(s, d).map((x) => x.sql);

  it('keeps T-SQL stored code and variable batches whole and splits on GO', () => {
    const script = `SELECT 1;
CREATE PROCEDURE p AS
BEGIN
  SELECT 1;
  SELECT 2;
END
GO
DECLARE @x INT = 1;
SELECT @x;
go
SELECT 'C:\\'; SELECT 3`;
    expect(split(script, 'mssql')).toEqual([
      'SELECT 1',
      'CREATE PROCEDURE p AS\nBEGIN\n  SELECT 1;\n  SELECT 2;\nEND',
      'DECLARE @x INT = 1;\nSELECT @x;',
      "SELECT 'C:\\'",
      'SELECT 3',
    ]);
    expect(split('BEGIN TRANSACTION; UPDATE t SET a = 1; COMMIT', 'mssql')).toEqual([
      'BEGIN TRANSACTION',
      'UPDATE t SET a = 1',
      'COMMIT',
    ]);
  });

  it('keeps Oracle PL/SQL units together until a slash line', () => {
    const script = `SELECT 1 FROM dual;
-- the function
CREATE OR REPLACE FUNCTION f RETURN NUMBER IS
BEGIN
  RETURN 1;
END;
/
BEGIN
  NULL;
END;
/
SELECT 2 FROM dual;`;
    const out = splitStatements(script, 'oracle');
    expect(out.map((x) => x.sql)).toEqual([
      'SELECT 1 FROM dual',
      '-- the function\nCREATE OR REPLACE FUNCTION f RETURN NUMBER IS\nBEGIN\n  RETURN 1;\nEND;',
      'BEGIN\n  NULL;\nEND;',
      'SELECT 2 FROM dual',
    ]);
    expect(script.slice(out[3]!.start, out[3]!.end)).toBe('SELECT 2 FROM dual');
  });

  it('treats backslashes literally outside MySQL', () => {
    expect(split("SELECT 'a\\'; SELECT 2", 'sqlite')).toEqual(["SELECT 'a\\'", 'SELECT 2']);
    expect(split("SELECT 'a\\'; SELECT 2", 'mysql')).toEqual(["SELECT 'a\\'; SELECT 2"]);
  });

  it('keeps a SQLite trigger body together', () => {
    const sql =
      'CREATE TABLE t (a int);\nCREATE TRIGGER tr AFTER INSERT ON t BEGIN\n  UPDATE t SET a = CASE WHEN a > 1 THEN 1 ELSE 2 END;\n  DELETE FROM t;\nEND;\nSELECT 1;';
    expect(splitStatements(sql, 'sqlite').map((s) => s.sql)).toEqual([
      'CREATE TABLE t (a int)',
      'CREATE TRIGGER tr AFTER INSERT ON t BEGIN\n  UPDATE t SET a = CASE WHEN a > 1 THEN 1 ELSE 2 END;\n  DELETE FROM t;\nEND',
      'SELECT 1',
    ]);
    // BEGIN as a transaction statement is not a block.
    expect(splitStatements('BEGIN; SELECT 1; COMMIT;', 'sqlite')).toHaveLength(3);
  });
});

describe('scriptStatement', () => {
  const dialects = ['mysql', 'postgres', 'sqlite', 'mssql', 'oracle'] as const;
  it.each(dialects)('round-trips through splitStatements (%s)', (d) => {
    const stmts =
      d === 'oracle'
        ? ['CREATE TABLE t (a NUMBER)', 'CREATE OR REPLACE PROCEDURE p AS BEGIN NULL; END;']
        : d === 'mssql'
          ? ['CREATE TABLE t (a int)', 'CREATE PROCEDURE p AS BEGIN SELECT 1; SELECT 2; END']
          : d === 'sqlite'
            ? [
                'CREATE TABLE t (a int)',
                'CREATE TRIGGER tr AFTER INSERT ON t BEGIN DELETE FROM t; END',
              ]
            : d === 'postgres'
              ? [
                  'CREATE TABLE t (a int)',
                  'CREATE FUNCTION f() RETURNS int AS $$ BEGIN RETURN 1; END $$ LANGUAGE plpgsql',
                ]
              : ['CREATE TABLE t (a int)', 'CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END'];
    const all = [...stmts, "INSERT INTO t VALUES ('a;b')"];
    const script = all.map((s) => scriptStatement(s, d)).join('');
    expect(splitStatements(script, d).map((s) => s.sql)).toEqual(all);
  });
});
