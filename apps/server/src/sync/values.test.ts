import { describe, expect, it } from 'vitest';
import { normValue, rowKey, sameValue } from './values.js';

describe('normValue', () => {
  it('matches equal values read differently', () => {
    expect(sameValue('12.50', 12.5)).toBe(true);
    expect(sameValue('007', 7)).toBe(true);
    expect(sameValue('-0.0', 0)).toBe(true);
    expect(sameValue(true, 1)).toBe(true);
    expect(sameValue('2025-01-02T03:04:05.000Z', '2025-01-02 03:04:05')).toBe(true);
    expect(sameValue({ b: 1, a: [1, 2] }, { a: [1, 2], b: 1 })).toBe(true);
  });

  it('keeps real differences', () => {
    expect(sameValue('12.5', '12.51')).toBe(false);
    expect(sameValue(null, '')).toBe(false);
    expect(sameValue('2025-01-02 03:04:05.1', '2025-01-02 03:04:05')).toBe(false);
    expect(sameValue('abc', 'ABC')).toBe(false);
    expect(normValue('2025-01-02T03:04:05+02:00')).toBe('2025-01-02T03:04:05+02:00');
  });

  it('builds row keys from the leading values', () => {
    expect(rowKey([1, 'x', 'ignored'], 2)).toBe(rowKey(['1', 'x', 'other'], 2));
  });
});
