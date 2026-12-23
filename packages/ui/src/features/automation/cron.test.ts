import { describe, expect, it } from 'vitest';
import { fromCron, toCron, type Picker } from './cron';

describe('schedule picker', () => {
  const cases: [Picker, string][] = [
    [{ every: 'minutes', interval: 1 }, '* * * * *'],
    [{ every: 'minutes', interval: 15 }, '*/15 * * * *'],
    [{ every: 'hour', minute: 5 }, '5 * * * *'],
    [{ every: 'day', hour: 2, minute: 30 }, '30 2 * * *'],
    [{ every: 'week', days: [1, 3, 5], hour: 8, minute: 0 }, '0 8 * * 1,3,5'],
    [{ every: 'month', day: 1, hour: 0, minute: 0 }, '0 0 1 * *'],
  ];
  it.each(cases)('round-trips %j', (p, cron) => {
    expect(toCron(p)).toBe(cron);
    expect(fromCron(cron)).toEqual(p);
  });
  it('keeps other expressions as custom', () => {
    for (const c of ['0 9-17 * * 1-5', '*/7 * * * *', '0 0 1 1 *', '0 0 L * *', 'bad'])
      expect(fromCron(c)).toEqual({ every: 'custom', cron: c });
  });
});
