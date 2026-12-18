import { describe, expect, it } from 'vitest';
import { processSystemJob } from './system.js';

describe('system processor', () => {
  it('answers ping jobs', async () => {
    const res = await processSystemJob({ kind: 'ping', at: Date.now() - 5 });
    expect(res.ok).toBe(true);
    expect(res.latencyMs).toBeGreaterThanOrEqual(5);
  });
});
