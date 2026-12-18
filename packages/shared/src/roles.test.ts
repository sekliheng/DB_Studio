import { describe, expect, it } from 'vitest';
import { hasRole } from './roles.js';
import { registerRequestSchema } from './auth.js';

describe('hasRole', () => {
  it('ranks admin > developer > viewer', () => {
    expect(hasRole('admin', 'developer')).toBe(true);
    expect(hasRole('developer', 'developer')).toBe(true);
    expect(hasRole('viewer', 'developer')).toBe(false);
  });
});

describe('registerRequestSchema', () => {
  it('normalizes email and enforces password length', () => {
    const ok = registerRequestSchema.parse({
      email: '  Ada@Example.COM ',
      password: 'longenough',
      displayName: 'Ada',
    });
    expect(ok.email).toBe('ada@example.com');
    expect(
      registerRequestSchema.safeParse({ email: 'a@b.co', password: 'short', displayName: 'x' })
        .success,
    ).toBe(false);
  });
});
