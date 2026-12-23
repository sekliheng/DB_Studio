import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptLegacy, desktopEnv, LEGACY_KEY_FILE, migrateLegacyData } from './legacy.js';

/** What Chromium's OSCrypt writes for safeStorage.encryptString on macOS / Linux. */
function seal(text: string, password: string, iterations: number, prefix = 'v10'): Buffer {
  const key = pbkdf2Sync(password, 'saltysalt', iterations, 16, 'sha1');
  const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  return Buffer.concat([Buffer.from(prefix), c.update(text, 'utf8'), c.final()]);
}

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'treedb-legacy-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('legacy master key', () => {
  it('decrypts a key sealed by the old app (macOS keychain password, 1003 rounds)', () => {
    const key = randomBytes(32).toString('base64');
    expect(decryptLegacy(seal(key, 'old-keychain-secret', 1003), 'old-keychain-secret', 1003)).toBe(
      key,
    );
  });

  it('decrypts Linux v10 values sealed without a keyring', () => {
    const key = randomBytes(32).toString('base64');
    expect(decryptLegacy(seal(key, 'peanuts', 1), 'peanuts', 1)).toBe(key);
  });

  it('fails with the wrong secret or an unknown format', () => {
    const sealed = seal('x'.repeat(44), 'right', 1003);
    expect(() => decryptLegacy(sealed, 'wrong', 1003)).toThrow();
    expect(() => decryptLegacy(Buffer.from('xyz123'), 'right', 1003)).toThrow(/format/);
  });
});

describe('data folder migration', () => {
  const oldFolder = (appData: string) => {
    const old = join(appData, 'DBStudio');
    mkdirSync(join(old, 'appdb'), { recursive: true });
    mkdirSync(join(old, 'Cache'), { recursive: true });
    mkdirSync(join(old, 'Local Storage/leveldb'), { recursive: true });
    writeFileSync(join(old, 'appdb/PG_VERSION'), '16');
    writeFileSync(join(old, 'Cache/data_0'), 'cache');
    writeFileSync(join(old, 'Local Storage/leveldb/000003.log'), 'settings');
    writeFileSync(join(old, 'window-state.json'), '{}');
    writeFileSync(join(old, 'master-key.bin'), 'v10sealed');
    writeFileSync(join(old, 'SingletonLock'), '');
    return old;
  };

  it('copies the old folder on first start and leaves it in place', () => {
    const appData = tmp();
    const old = oldFolder(appData);
    const next = join(appData, 'TreeDB');
    expect(migrateLegacyData(appData, next)).toBe(true);
    expect(readFileSync(join(next, 'appdb/PG_VERSION'), 'utf8')).toBe('16');
    expect(existsSync(join(next, 'Local Storage/leveldb/000003.log'))).toBe(true);
    expect(existsSync(join(next, 'window-state.json'))).toBe(true);
    // Caches and locks are skipped; the key waits to be re-sealed under the new name.
    expect(existsSync(join(next, 'Cache'))).toBe(false);
    expect(existsSync(join(next, 'SingletonLock'))).toBe(false);
    expect(existsSync(join(next, 'master-key.bin'))).toBe(false);
    expect(readFileSync(join(next, LEGACY_KEY_FILE), 'utf8')).toBe('v10sealed');
    expect(existsSync(join(old, 'master-key.bin'))).toBe(true);
    expect(existsSync(join(old, 'appdb/PG_VERSION'))).toBe(true);
  });

  it('does nothing when TreeDB already has data or there is no old folder', () => {
    const appData = tmp();
    oldFolder(appData);
    const next = join(appData, 'TreeDB');
    mkdirSync(next);
    expect(migrateLegacyData(appData, next)).toBe(false);
    expect(existsSync(join(next, 'appdb'))).toBe(false);
    const empty = tmp();
    expect(migrateLegacyData(empty, join(empty, 'TreeDB'))).toBe(false);
  });
});

describe('desktop env variables', () => {
  it('prefers TREEDB_*, falls back to DBSTUDIO_* with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubEnv('DBSTUDIO_LOG_LEVEL', 'debug');
    expect(desktopEnv('LOG_LEVEL')).toBe('debug');
    expect(desktopEnv('LOG_LEVEL')).toBe('debug');
    expect(warn).toHaveBeenCalledTimes(1);
    vi.stubEnv('TREEDB_LOG_LEVEL', 'info');
    expect(desktopEnv('LOG_LEVEL')).toBe('info');
    warn.mockRestore();
  });
});
