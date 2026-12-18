import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, hexDump, imageMime } from './binary';

describe('binary helpers', () => {
  it('round-trips base64 and dumps hex', () => {
    const b = base64ToBytes(bytesToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x41])));
    expect(imageMime(b)).toBe('image/png');
    expect(hexDump(b)).toBe(`00000000  89 50 4e 47 41${' '.repeat(33)}  .PNGA`);
  });
});
