import { describe, expect, it } from 'vitest';
import { findMatches, replaceIn } from './find';

describe('find & replace', () => {
  const grid = [
    ['Alpha', 'beta'],
    ['ALPHABET', null],
  ];
  const textAt = ({ row, col }: { row: number; col: number }) => grid[row]?.[col] ?? undefined;
  it('finds case-insensitively by default', () => {
    expect(findMatches(2, 2, textAt, { text: 'alpha', matchCase: false })).toEqual([
      { row: 0, col: 0 },
      { row: 1, col: 0 },
    ]);
    expect(findMatches(2, 2, textAt, { text: 'alpha', matchCase: true })).toEqual([]);
  });
  it('replaces literal text, including regex characters', () => {
    expect(replaceIn('a.b A.B', { text: 'a.b', matchCase: false }, '$1')).toBe('$1 $1');
  });
});
