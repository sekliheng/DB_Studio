import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb } from 'node:crypto';
import { promisify } from 'node:util';
import type { ConnectionsExportFile } from '@dbstudio/shared';

const scrypt = promisify(scryptCb) as (
  pw: string,
  salt: Buffer,
  len: number,
  opts: object,
) => Promise<Buffer>;
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };

/** Encrypt a JSON payload with a user passphrase (for connection export files). */
export async function sealWithPassphrase(
  payload: unknown,
  passphrase: string,
): Promise<ConnectionsExportFile> {
  const salt = randomBytes(16);
  const key = await scrypt(passphrase, salt, 32, { ...PARAMS, maxmem: 64 * 1024 * 1024 });
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return {
    format: 'dbstudio-connections',
    version: 1,
    kdf: { name: 'scrypt', salt: salt.toString('base64'), ...PARAMS },
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

export async function openWithPassphrase<T>(
  file: ConnectionsExportFile,
  passphrase: string,
): Promise<T> {
  const { N, r, p } = file.kdf;
  if (N > 2 ** 20 || r > 16 || p > 4) throw new Error('Unsupported key derivation parameters');
  const key = await scrypt(passphrase, Buffer.from(file.kdf.salt, 'base64'), 32, {
    N,
    r,
    p,
    maxmem: 256 * 1024 * 1024,
  });
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(file.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(file.data, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8')) as T;
}
