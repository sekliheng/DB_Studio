import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from './crypto.js';

const key = randomBytes(32).toString('base64');

describe('SecretBox', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const box = new SecretBox(key);
    const a = box.encrypt('hunter2', 'conn-1');
    const b = box.encrypt('hunter2', 'conn-1');
    expect(a).not.toBe(b);
    expect(a).not.toContain('hunter2');
    expect(box.decrypt(a, 'conn-1')).toBe('hunter2');
  });

  it('rejects tampering, wrong AAD and wrong key', () => {
    const box = new SecretBox(key);
    const env = box.encrypt('secret', 'conn-1');
    expect(() => box.decrypt(env, 'conn-2')).toThrow();
    expect(() =>
      new SecretBox(randomBytes(32).toString('base64')).decrypt(env, 'conn-1'),
    ).toThrow();
    const raw = Buffer.from(env.slice(3), 'base64');
    raw[raw.length - 1]! ^= 1;
    expect(() => box.decrypt('v1:' + raw.toString('base64'), 'conn-1')).toThrow();
  });

  it('rejects keys that are not 32 bytes', () => {
    expect(() => new SecretBox(randomBytes(16).toString('base64'))).toThrow();
  });
});
