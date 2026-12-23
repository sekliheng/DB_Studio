import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SqliteFilePolicy } from './sqlite-files.js';

const base = mkdtempSync(join(tmpdir(), 'dbs-sqlite-policy-'));
const allowed = join(base, 'allowed');
const outside = join(base, 'outside');
mkdirSync(outside, { recursive: true });
writeFileSync(join(outside, 'secret.db'), '');
const policy = new SqliteFilePolicy([allowed]);
writeFileSync(join(allowed, 'ok.db'), '');
symlinkSync(join(outside, 'secret.db'), join(allowed, 'link.db'));

afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('SqliteFilePolicy', () => {
  it('allows files inside the configured folders, including new ones', () => {
    expect(policy.check(join(allowed, 'ok.db'), false)).toMatch(/ok\.db$/);
    expect(policy.check(join(allowed, 'new.db'), true)).toMatch(/new\.db$/);
    expect(policy.check(':memory:', false)).toBe(':memory:');
  });

  it('refuses files outside, path tricks and symlinks that leave the folder', () => {
    expect(() => policy.check(join(outside, 'secret.db'), false)).toThrow(/must be inside/);
    expect(() => policy.check(join(allowed, '..', 'outside', 'secret.db'), false)).toThrow(
      /must be inside/,
    );
    expect(() => policy.check(join(allowed, 'link.db'), false)).toThrow(/must be inside/);
    expect(() => policy.check('relative.db', false)).toThrow(/absolute/);
  });

  it('allows any absolute path in desktop mode', () => {
    expect(new SqliteFilePolicy('any').check(join(outside, 'secret.db'), false)).toMatch(
      /secret\.db$/,
    );
  });
});
