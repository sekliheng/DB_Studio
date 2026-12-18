import { afterEach, describe, expect, it } from 'vitest';
import { clearDrivers, getDriver, registerDriver, registeredEngines } from './registry.js';
import type { DatabaseDriver } from './types.js';

describe('driver registry', () => {
  afterEach(() => clearDrivers());

  it('registers and resolves drivers by engine', () => {
    const fake = { engine: 'postgres' } as DatabaseDriver;
    registerDriver(fake);
    expect(getDriver('postgres')).toBe(fake);
    expect(registeredEngines()).toEqual(['postgres']);
  });

  it('throws a readable error for unknown engines', () => {
    expect(() => getDriver('oracle')).toThrow(/No driver registered for engine "oracle"/);
  });
});
