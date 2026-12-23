import { describe, expect, it } from 'vitest';
import { toSample } from './status';

describe('toSample', () => {
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
  it('turns cumulative counters into rates', () => {
    const a = { at: at(0), queries: 100, transactions: 10, bytesIn: 0, counters: [] };
    const b = {
      at: at(2),
      queries: 160,
      transactions: 14,
      bytesIn: 4096,
      counters: [],
      connections: 3,
    };
    expect(toSample(a, b)).toMatchObject({ qps: 30, tps: 2, inKBps: 2, connections: 3 });
  });
  it('has no rate for the first snapshot or a counter reset', () => {
    const b = { at: at(2), queries: 160, counters: [] };
    expect(toSample(undefined, b).qps).toBeUndefined();
    expect(toSample({ at: at(0), queries: 500, counters: [] }, b).qps).toBeUndefined();
  });
});
