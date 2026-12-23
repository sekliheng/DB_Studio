import { describe, expect, it } from 'vitest';
import type { EditColumn } from './columns';
import { EMPTY_PENDING } from './pending';
import { convertPasted, parseClipboard, planPaste } from './paste';

const col = (name: string, family: EditColumn['family'], index: number, readOnly = false) =>
  ({ name, family, dataType: family, index, readOnly }) as EditColumn;

describe('parseClipboard', () => {
  it('reads tab and newline separated blocks', () => {
    expect(parseClipboard('a\tb\nc\td')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('handles \\r\\n line endings and drops the trailing newline', () => {
    expect(parseClipboard('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('keeps tabs, newlines and doubled quotes inside quoted cells', () => {
    expect(parseClipboard('"x\ty"\t"line 1\r\nline 2"\t"say ""hi"""\n')).toEqual([
      ['x\ty', 'line 1\nline 2', 'say "hi"'],
    ]);
  });

  it('keeps empty cells', () => {
    expect(parseClipboard('a\t\tc\n\t\t')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });

  it('takes text without tabs or line breaks literally', () => {
    expect(parseClipboard('"quoted"')).toEqual([['"quoted"']]);
    expect(parseClipboard('one value\n')).toEqual([['one value']]);
    expect(parseClipboard('')).toEqual([['']]);
  });
});

describe('convertPasted', () => {
  const ok = (value: unknown) => ({ ok: true, value });
  it('converts numbers and refuses text in number columns', () => {
    expect(convertPasted(' 42 ', col('n', 'number', 0), true)).toEqual(ok(42));
    expect(convertPasted('1,234.5', col('n', 'number', 0), true)).toEqual(ok(1234.5));
    expect(convertPasted('-1e3', col('n', 'number', 0), true)).toEqual(ok(-1000));
    expect(convertPasted('lots', col('n', 'number', 0), true)).toEqual({
      ok: false,
      error: 'number',
    });
    expect(convertPasted('', col('n', 'number', 0), true).ok).toBe(false);
  });

  it('keeps big integers as exact text', () => {
    expect(convertPasted('9007199254740993', col('b', 'bigint', 0), true)).toEqual(
      ok('9007199254740993'),
    );
    expect(convertPasted('1.5', col('b', 'bigint', 0), true).ok).toBe(false);
  });

  it('converts booleans, dates, times and JSON', () => {
    expect(convertPasted('TRUE', col('b', 'boolean', 0), true)).toEqual(ok(true));
    expect(convertPasted('no', col('b', 'boolean', 0), true)).toEqual(ok(false));
    expect(convertPasted('maybe', col('b', 'boolean', 0), true).ok).toBe(false);
    expect(convertPasted('2024-02-29', col('d', 'date', 0), true)).toEqual(ok('2024-02-29'));
    expect(convertPasted('29/02/2024', col('d', 'date', 0), true).ok).toBe(false);
    expect(convertPasted('10:20:30', col('t', 'time', 0), true)).toEqual(ok('10:20:30'));
    expect(convertPasted('2024-01-02 10:20:30', col('d', 'datetime', 0), true)).toEqual(
      ok('2024-01-02 10:20:30'),
    );
    expect(convertPasted('2024-01-02T10:20:30+02:00', col('d', 'datetime', 0), true).ok).toBe(true);
    expect(convertPasted('{"a":1}', col('j', 'json', 0), true)).toEqual(ok('{"a":1}'));
    expect(convertPasted('{a:1}', col('j', 'json', 0), true).ok).toBe(false);
  });

  it('treats exact NULL as SQL NULL only when the setting is on', () => {
    expect(convertPasted('NULL', col('s', 'string', 0), true)).toEqual(ok(null));
    expect(convertPasted('NULL', col('n', 'number', 0), true)).toEqual(ok(null));
    expect(convertPasted('NULL', col('s', 'string', 0), false)).toEqual(ok('NULL'));
    expect(convertPasted('null', col('s', 'string', 0), true)).toEqual(ok('null'));
  });

  it('keeps an empty string an empty string in text columns', () => {
    expect(convertPasted('', col('s', 'string', 0), true)).toEqual(ok(''));
  });
});

describe('planPaste', () => {
  const columns = [col('id', 'number', 0, true), col('name', 'string', 1), col('qty', 'number', 2)];
  const baseRows = [
    [1, 'a', 10],
    [2, 'b', 20],
  ];
  const plan = (data: string[][], start: { row: number; col: number }, addRows = true) =>
    planPaste({
      data,
      start,
      columns,
      baseRows,
      resultNames: ['id', 'name', 'qty'],
      rowCount: 2,
      deleted: [],
      nullAsNull: true,
      addRows,
    });

  it('fills across and down from the start cell, skipping read-only columns', () => {
    const p = plan([['x', '1']], { row: 0, col: 0 });
    expect(p.apply(EMPTY_PENDING).edits).toEqual({ 0: { name: '1' } });
    const q = plan(
      [
        ['x', '11'],
        ['y', '22'],
      ],
      { row: 0, col: 1 },
    );
    expect(q.apply(EMPTY_PENDING).edits).toEqual({
      0: { name: 'x', qty: 11 },
      1: { name: 'y', qty: 22 },
    });
    expect(q.applied).toBe(4);
  });

  it('reports invalid cells and leaves them out', () => {
    const p = plan([['x', 'lots']], { row: 1, col: 1 });
    expect(p.errors).toEqual(new Map([['1:2', 'number']]));
    expect(p.apply(EMPTY_PENDING).edits).toEqual({ 1: { name: 'x' } });
  });

  it('adds rows past the end only when asked', () => {
    const data = [['x'], ['y'], ['z']];
    const yes = plan(data, { row: 1, col: 1 });
    expect(yes.extraRows).toBe(2);
    const after = yes.apply(EMPTY_PENDING);
    expect(after.inserted).toEqual([{ name: 'y' }, { name: 'z' }]);
    const no = plan(data, { row: 1, col: 1 }, false);
    expect(no.apply(EMPTY_PENDING).inserted).toEqual([]);
    expect(no.apply(EMPTY_PENDING).edits).toEqual({ 1: { name: 'x' } });
  });
});
