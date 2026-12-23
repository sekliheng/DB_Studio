import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { decryptLegacy, LEGACY_KEY_FILE, legacyPasswords } from './legacy.js';

/**
 * The master key that encrypts saved passwords and keys (AES-256-GCM in the server). It is created
 * on first start and stored encrypted with the OS keychain (macOS Keychain, Windows DPAPI, Linux
 * Secret Service) via Electron's safeStorage. Without a keychain it falls back to a file readable
 * only by the user, and says so.
 */
export function loadMasterKey(userData: string): {
  key: string;
  protectedByKeychain: boolean;
  /** Set when a key copied from the old app could not be unlocked. */
  lostLegacyKey?: boolean;
} {
  const sealed = join(userData, 'master-key.bin');
  const plain = join(userData, 'master-key.txt');
  const legacy = join(userData, LEGACY_KEY_FILE);
  const canSeal = safeStorage.isEncryptionAvailable();

  if (existsSync(sealed)) {
    if (!canSeal)
      throw new Error(
        'The OS keychain is not available, so the saved master key cannot be unlocked.',
      );
    return { key: safeStorage.decryptString(readFileSync(sealed)), protectedByKeychain: true };
  }
  if (existsSync(plain)) {
    const key = readFileSync(plain, 'utf8').trim();
    return { key, protectedByKeychain: false };
  }
  let lostLegacyKey = false;
  let key: string | undefined;
  if (existsSync(legacy)) {
    key = unsealLegacy(readFileSync(legacy), canSeal);
    lostLegacyKey = !key;
    if (key) rmSync(legacy);
  }
  key ??= randomBytes(32).toString('base64');
  if (canSeal) {
    writeFileSync(sealed, safeStorage.encryptString(key), { mode: 0o600 });
    return { key, protectedByKeychain: true, lostLegacyKey };
  }
  writeFileSync(plain, key, { mode: 0o600 });
  chmodSync(plain, 0o600);
  return { key, protectedByKeychain: false, lostLegacyKey };
}

/** The master key the old app sealed, or undefined when no method unlocks it. */
function unsealLegacy(buf: Buffer, canSeal: boolean): string | undefined {
  const valid = (k: string) => /^[A-Za-z0-9+/]{43}=$/.test(k);
  // Windows (and Linux with the same keyring secret): the copied Local State holds the old key.
  if (canSeal)
    try {
      const k = safeStorage.decryptString(buf);
      if (valid(k)) return k;
    } catch {
      // sealed under the old name's keychain entry
    }
  for (const { password, iterations } of legacyPasswords())
    try {
      const k = decryptLegacy(buf, password, iterations);
      if (valid(k)) return k;
    } catch {
      // wrong secret, try the next
    }
  return undefined;
}
