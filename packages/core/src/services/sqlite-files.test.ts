import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SqliteFilePolicy } from './sqlite-files.js';

const base = mkdtempSync(join(tmpdir(), 'treedb-sqlite-policy-'));
writeFileSync(join(base, 'ok.db'), '');
symlinkSync(join(base, 'ok.db'), join(base, 'link.db'));
const policy = new SqliteFilePolicy();

afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('SqliteFilePolicy', () => {
  it('opens any absolute path, new files and :memory:', () => {
    expect(policy.check(join(base, 'ok.db'), false)).toMatch(/ok\.db$/);
    expect(policy.check(join(base, 'new.db'), true)).toMatch(/new\.db$/);
    expect(policy.check(':memory:', false)).toBe(':memory:');
  });

  it('resolves symlinks and refuses relative paths', () => {
    expect(policy.check(join(base, 'link.db'), false)).toMatch(/ok\.db$/);
    expect(() => policy.check('relative.db', false)).toThrow(/absolute/);
  });

  it('reports a missing folder when asked to create the file', () => {
    expect(() => policy.check(join(base, 'nope', 'x.db'), true)).toThrow(/does not exist/);
  });
});
