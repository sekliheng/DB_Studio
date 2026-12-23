import { describe, expect, it } from 'vitest';
import { formatDate } from './date-format';

describe('formatDate', () => {
  it('shows values as they are by default', () => {
    expect(formatDate('2026-02-03T04:05:06.789Z', '')).toBe('2026-02-03T04:05:06.789Z');
  });

  it('keeps fractions and the offset, without converting', () => {
    expect(formatDate('2026-02-03T04:05:06.789Z', 'yyyy-MM-dd HH:mm:ss')).toBe(
      '2026-02-03 04:05:06.789 Z',
    );
    expect(formatDate('2026-02-03 14:05:06+07', 'MM/dd/yyyy hh:mm:ss a')).toBe(
      '02/03/2026 02:05:06 PM +07',
    );
  });

  it('leaves the time out of plain dates', () => {
    expect(formatDate('2026-02-03', 'dd.MM.yyyy HH:mm:ss')).toBe('03.02.2026');
    expect(formatDate('2026-02-03', 'd MMM yyyy HH:mm:ss')).toBe('3 Feb 2026');
  });

  it('leaves other values alone', () => {
    for (const v of ['infinity', '12:30:00', '0044-03-15 BC', '2026-02'])
      expect(formatDate(v, 'dd/MM/yyyy HH:mm:ss')).toBe(v);
  });
});
