import { describe, expect, it } from 'vitest';
import { columnsOf, parseDocs, parsePart } from './text';

describe('mongo query text', () => {
  it('accepts parts with and without braces', () => {
    expect(parsePart('')).toBeUndefined();
    expect(parsePart('country: "DE"')).toEqual({ country: 'DE' });
    expect(parsePart('{ a: { $gt: 1 } }')).toEqual({ a: { $gt: 1 } });
    expect(() => parsePart('{ a: ')).toThrow();
  });
  it('reads one or many documents', () => {
    expect(parseDocs('{a:1}')).toEqual([{ a: 1 }]);
    expect(parseDocs('[{a:1},{b:2}]')).toHaveLength(2);
    expect(() => parseDocs('[1]')).toThrow();
    expect(() => parseDocs('[]')).toThrow();
  });
  it('collects columns in order', () => {
    expect(columnsOf([{ doc: { a: 1, b: 1 } }, { doc: { c: 1, a: 2 } }])).toEqual(['a', 'b', 'c']);
  });
});
