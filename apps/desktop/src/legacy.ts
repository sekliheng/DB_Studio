import { execFileSync } from 'node:child_process';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { cpSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Backward compatibility with the app's former name, DBStudio. This is the only desktop code that
 * may still say "DBStudio": the old data folder, the old keychain entry and old env variables.
 */
export const LEGACY_NAME = 'DBStudio';

/** Copied from the old folder as `legacy-master-key.bin`; master-key.ts re-seals it. */
export const LEGACY_KEY_FILE = 'legacy-master-key.bin';

/** Chromium caches and locks: rebuilt on start, not worth copying. */
const SKIP = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GraphiteDawnCache',
  'GPUPersistentCache',
  'Shared Dictionary',
  'blob_storage',
  'Crashpad',
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  'lockfile',
]);

/**
 * First start of TreeDB: copy the DBStudio data folder (saved connections and their encrypted
 * credentials in the app DB, settings, layout, query history, files) to the new one. The old
 * folder is left in place. Returns true when it copied.
 */
export function migrateLegacyData(appData: string, userData: string): boolean {
  const old = join(appData, LEGACY_NAME);
  if (existsSync(userData) || !existsSync(old) || old === userData) return false;
  cpSync(old, userData, {
    recursive: true,
    filter: (src) => {
      const rel = src.slice(old.length + 1);
      if (!rel) return true;
      const top = rel.split(/[\\/]/)[0]!;
      return !SKIP.has(top) && rel !== 'master-key.bin';
    },
  });
  // The old master key is sealed with the old app's keychain entry; master-key.ts unseals it
  // once and seals it again for TreeDB.
  if (existsSync(join(old, 'master-key.bin')))
    cpSync(join(old, 'master-key.bin'), join(userData, LEGACY_KEY_FILE));
  writeFileSync(
    join(userData, 'migrated-from.txt'),
    `Copied from ${old} on ${new Date().toISOString()}. The old folder was not changed.\n`,
  );
  return true;
}

/**
 * Decrypts a value Chromium's OSCrypt sealed for the old app name (Electron safeStorage):
 * `v10` + AES-128-CBC, key = PBKDF2-SHA1(password, "saltysalt"), IV of 16 spaces.
 * The password is the old "DBStudio Safe Storage" keychain entry on macOS, "peanuts" for `v10`
 * on Linux without a keyring, or the old keyring secret for `v11` on Linux. Windows needs none of
 * this: its key lives in the copied "Local State" file, so safeStorage reads old values directly.
 */
export function decryptLegacy(sealed: Buffer, password: string, iterations: number): string {
  const prefix = sealed.subarray(0, 3).toString('latin1');
  if (prefix !== 'v10' && prefix !== 'v11') throw new Error('Unknown encryption format');
  const key = pbkdf2Sync(password, 'saltysalt', iterations, 16, 'sha1');
  const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  return Buffer.concat([decipher.update(sealed.subarray(3)), decipher.final()]).toString('utf8');
}

/** The old app's safe-storage password, read from the OS keychain (asks the user on macOS). */
export function legacyPasswords(): { password: string; iterations: number }[] {
  const out: { password: string; iterations: number }[] = [];
  const read = (cmd: string, args: string[]) => {
    try {
      return execFileSync(cmd, args, { encoding: 'utf8', timeout: 120_000 }).trim();
    } catch {
      return '';
    }
  };
  if (process.platform === 'darwin') {
    const pw = read('security', [
      'find-generic-password',
      '-w',
      '-s',
      `${LEGACY_NAME} Safe Storage`,
      '-a',
      `${LEGACY_NAME} Key`,
    ]);
    if (pw) out.push({ password: pw, iterations: 1003 });
  } else if (process.platform === 'linux') {
    for (const app of [LEGACY_NAME, LEGACY_NAME.toLowerCase()]) {
      const pw = read('secret-tool', ['lookup', 'application', app]);
      if (pw) out.push({ password: pw, iterations: 1 });
    }
    out.push({ password: 'peanuts', iterations: 1 });
  }
  return out;
}

let warned = false;

/** Reads a desktop env variable: TREEDB_<name>, or the old DBSTUDIO_<name> with a one-time warning. */
export function desktopEnv(name: string): string | undefined {
  const value = process.env[`TREEDB_${name}`];
  if (value !== undefined) return value;
  const old = process.env[`DBSTUDIO_${name}`];
  if (old !== undefined && !warned) {
    warned = true;
    console.warn(`TreeDB: DBSTUDIO_${name} is deprecated; use TREEDB_${name} instead.`);
  }
  return old;
}
