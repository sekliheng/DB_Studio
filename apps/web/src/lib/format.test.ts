import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration } from './format';

describe('format', () => {
  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(80 * 1024 * 1024)).toBe('80 MB');
  });
  it('formats uptime', () => {
    expect(formatDuration(90)).toBe('1m 30s');
    expect(formatDuration(3 * 86400 + 7200)).toBe('3d 2h');
  });
});
