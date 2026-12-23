import { describe, expect, it } from 'vitest';
import { formatRows, parseTsv } from './copy-as';

const header = ['id', 'name'];
const rows = [
  [1, 'a,"b"'],
  [2, null],
];

describe('copy as', () => {
  it('formats CSV, JSON and Markdown', () => {
    expect(formatRows('csv', header, rows)).toBe('id,name\r\n1,"a,""b"""\r\n2,');
    expect(JSON.parse(formatRows('json', header, rows))).toEqual([
      { id: 1, name: 'a,"b"' },
      { id: 2, name: null },
    ]);
    expect(formatRows('markdown', header, [[1, 'x|y']])).toBe(
      '| id | name |\n| --- | --- |\n| 1 | x\\|y |',
    );
    expect(formatRows('tsvHeader', header, [[1, 'x']])).toBe('id\tname\n1\tx');
  });

  it('parses spreadsheet clipboard text', () => {
    expect(parseTsv('a\tb\r\n"multi\nline"\t"q""uote"\n')).toEqual([
      ['a', 'b'],
      ['multi\nline', 'q"uote'],
    ]);
  });
});
