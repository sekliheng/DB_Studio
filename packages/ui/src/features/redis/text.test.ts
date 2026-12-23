import { describe, expect, it } from 'vitest';
import { formatTtl, prettyJson, show, toPattern } from './text';

describe('redis text', () => {
  it('shows bytes as hex', () => {
    expect(show('héllo')).toBe('héllo');
    expect(show({ b64: btoa('\xffa\\') })).toBe('\\xffa\\x5c');
  });
  it('turns search text into a pattern', () => {
    expect([toPattern(''), toPattern('user'), toPattern('user:*')]).toEqual([
      '*',
      '*user*',
      'user:*',
    ]);
  });
  it('formats JSON values and times', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson('12')).toBeUndefined();
    expect(prettyJson('{oops')).toBeUndefined();
    expect([5, 65, 3700, 90000].map(formatTtl)).toEqual(['5s', '1m 5s', '1h 1m', '1d 1h']);
  });
});
