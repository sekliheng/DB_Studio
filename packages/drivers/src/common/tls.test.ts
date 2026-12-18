import { describe, expect, it } from 'vitest';
import { toTlsOptions } from './tls.js';

describe('toTlsOptions', () => {
  it('maps modes to verification settings', () => {
    expect(toTlsOptions(undefined)).toBeUndefined();
    expect(toTlsOptions({ mode: 'disable' })).toBeUndefined();
    expect(toTlsOptions({ mode: 'require' })?.rejectUnauthorized).toBe(false);
    const ca = toTlsOptions({ mode: 'verify-ca', ca: 'PEM' }, 'db.example.com')!;
    expect(ca.rejectUnauthorized).toBe(true);
    expect(ca.checkServerIdentity?.('x', {} as never)).toBeUndefined();
    const full = toTlsOptions({ mode: 'verify-full' }, 'db.example.com')!;
    expect(full.rejectUnauthorized).toBe(true);
    expect(full.servername).toBe('db.example.com');
    expect(full.checkServerIdentity).toBeUndefined();
  });

  it('does not set SNI for IP addresses', () => {
    expect(toTlsOptions({ mode: 'require' }, '10.0.0.5')?.servername).toBeUndefined();
  });
});
