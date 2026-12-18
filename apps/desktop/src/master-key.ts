import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';

/**
 * The master key that encrypts saved passwords and keys (AES-256-GCM in the server). It is created
 * on first start and stored encrypted with the OS keychain (macOS Keychain, Windows DPAPI, Linux
 * Secret Service) via Electron's safeStorage. Without a keychain it falls back to a file readable
 * only by the user, and says so.
 */
export function loadMasterKey(userData: string): { key: string; protectedByKeychain: boolean } {
  const sealed = join(userData, 'master-key.bin');
  const plain = join(userData, 'master-key.txt');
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
  const key = randomBytes(32).toString('base64');
  if (canSeal) {
    writeFileSync(sealed, safeStorage.encryptString(key), { mode: 0o600 });
    return { key, protectedByKeychain: true };
  }
  writeFileSync(plain, key, { mode: 0o600 });
  chmodSync(plain, 0o600);
  return { key, protectedByKeychain: false };
}
