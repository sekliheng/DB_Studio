import { describe, expect, it } from 'vitest';
import { hasRole } from './roles.js';

describe('hasRole', () => {
  it('ranks admin > developer > viewer', () => {
    expect(hasRole('admin', 'developer')).toBe(true);
    expect(hasRole('developer', 'developer')).toBe(true);
    expect(hasRole('viewer', 'developer')).toBe(false);
  });
});
