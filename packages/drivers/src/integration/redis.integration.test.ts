import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RedisChange, RedisText } from '@dbstudio/shared';
import { createRedisDriver } from '../redis/index.js';
import type { DriverSession } from '../types.js';
import { TEST_DBS } from './env.js';

const driver = createRedisDriver();
const ops = driver.redis!;
// db15 is empty in the seed.
const database = 'db15';

describe('Redis (integration)', () => {
  let s: DriverSession;
  const apply = (c: RedisChange) => ops.applyChange(s, c);
  const get = (key: RedisText, from = '0', count = 200) =>
    ops.get(s, { database, key, from, count });
  beforeAll(async () => {
    s = await driver.connect({ ...TEST_DBS.redis, database });
    await ops.command(s, 'FLUSHDB');
  });
  afterAll(async () => {
    await ops.command(s, 'FLUSHDB');
    await s?.close();
  });

  it('reports the server and lists numbered databases', async () => {
    expect((await driver.getServerInfo(s)).version).toMatch(/^Redis 7\./);
    expect(await driver.listDatabases(s)).toHaveLength(16);
  });

  it('edits every type and pages through it', async () => {
    await apply({ kind: 'set', key: 'str', value: 'héllo "x"\n' });
    expect(await get('str')).toMatchObject({ type: 'string', ttl: -1, value: 'héllo "x"\n' });
    await apply({ kind: 'expire', key: 'str', seconds: 100 });
    await apply({ kind: 'set', key: 'str', value: 'kept' });
    expect((await get('str')).ttl).toBeGreaterThan(90);
    await apply({ kind: 'expire', key: 'str', seconds: null });
    expect((await get('str')).ttl).toBe(-1);

    await apply({ kind: 'hashSet', key: 'h', field: 'a', value: '1' });
    await apply({ kind: 'hashSet', key: 'h', field: 'b', oldField: 'a', value: '2' });
    expect((await get('h')).rows).toEqual([['b', '2']]);

    for (const v of ['x', 'y', 'x', 'z'])
      await apply({ kind: 'listPush', key: 'l', end: 'tail', value: v });
    await expect(
      apply({ kind: 'listRemove', key: 'l', index: 2, expect: 'y' }),
    ).rejects.toMatchObject({ code: 'ROW_CONFLICT' });
    await apply({ kind: 'listRemove', key: 'l', index: 2, expect: 'x' });
    expect((await get('l')).rows).toEqual([
      ['0', 'x'],
      ['1', 'y'],
      ['2', 'z'],
    ]);
    const first = await get('l', '0', 2);
    expect(first.next).toBe('2');
    expect((await get('l', first.next, 2)).rows).toEqual([['2', 'z']]);

    await apply({ kind: 'setAdd', key: 's', member: 'm' });
    expect((await get('s')).rows).toEqual([['m']]);
    await apply({ kind: 'zsetAdd', key: 'z', member: 'm', score: '1.5' });
    expect((await get('z')).rows).toEqual([['m', '1.5']]);
    await apply({ kind: 'streamAdd', key: 'x', fields: [['f', 'v']] });
    await apply({ kind: 'streamAdd', key: 'x', fields: [['f', 'w']] });
    const page = await get('x', '0', 1);
    expect(page.entries![0]!.fields).toEqual([['f', 'w']]);
    expect((await get('x', page.next, 1)).entries![0]!.fields).toEqual([['f', 'v']]);
  });

  it('keeps binary keys and values intact', async () => {
    const key = { b64: Buffer.from([0xff, 0x00, 0x61]).toString('base64') };
    const value = { b64: Buffer.from([0xfe, 0xff]).toString('base64') };
    await apply({ kind: 'set', key, value });
    expect((await get(key)).value).toEqual(value);
    const scan = await ops.scan(s, { database, cursor: '0', match: '*', count: 200 });
    expect(scan.keys.map((k) => k.key)).toContainEqual(key);
    expect(ops.buildChange({ kind: 'delete', keys: [key, 'a b'] })).toEqual([
      'UNLINK "\\xff\\x00a" "a b"',
    ]);
    await apply({ kind: 'delete', keys: [key] });
    await expect(get(key)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('scans by pattern and type, and never overwrites on rename', async () => {
    const scan = async (match: string, type?: 'hash') =>
      (await ops.scan(s, { database, cursor: '0', match, type, count: 200 })).keys.map(
        (k) => k.key,
      );
    expect(await scan('s*')).toEqual(expect.arrayContaining(['s', 'str']));
    expect(await scan('*', 'hash')).toEqual(['h']);
    await expect(apply({ kind: 'rename', key: 'h', to: 'str' })).rejects.toThrow(/already exists/);
    await apply({ kind: 'rename', key: 'h', to: 'h2' });
    expect(await scan('h*')).toEqual(['h2']);
  });

  it('runs console lines and classifies them', async () => {
    expect((await ops.command(s, "SET \"a key\" 'it\\'s'")).text).toBe('OK');
    expect((await ops.command(s, 'GET "a key"')).text).toBe('"it\'s"');
    expect((await ops.command(s, 'LRANGE l 0 1')).text).toBe('1) "x"\n2) "y"');
    expect(await ops.command(s, 'LPUSH str x')).toMatchObject({ error: true });
    expect(await ops.command(s, 'LPUSH')).toMatchObject({ error: true });
    expect(await ops.inspect(s, 'get x')).toEqual({ write: false, destructive: false });
    expect(await ops.inspect(s, 'CONFIG GET port')).toEqual({ write: false, destructive: false });
    expect(await ops.inspect(s, 'config set port 1')).toEqual({ write: true, destructive: true });
    expect(await ops.inspect(s, 'set a b')).toEqual({ write: true, destructive: false });
    expect(await ops.inspect(s, 'FLUSHALL')).toEqual({ write: true, destructive: true });
    expect(await ops.inspect(s, "eval 'return 1' 0")).toMatchObject({ write: true });
    expect(ops.redact('CONFIG SET requirepass hunter2')).toBe('CONFIG SET requirepass ••••••');
    expect(ops.redact('GET  a')).toBe('GET  a');
    for (const bad of [
      'SUBSCRIBE c',
      'select 1',
      'BLPOP l 0',
      'XREAD BLOCK 0 STREAMS x $',
      'nope 1',
      '"x',
    ])
      await expect(ops.inspect(s, bad)).rejects.toThrow();
  });

  it('monitors clients and hides secrets', async () => {
    const m = driver.monitor!;
    expect((await m.listProcesses(s)).filter((p) => p.self)).toHaveLength(1);
    expect((await m.listVariables(s)).find((v) => v.name === 'requirepass')?.editable).toBe(false);
    expect(m.buildSetVariable('maxmemory-policy', 'allkeys lru')).toEqual([
      'CONFIG SET maxmemory-policy "allkeys lru"',
    ]);
    expect(() => m.buildSetVariable('requirepass', 'x')).toThrow();
    expect((await m.getStatus(s)).queries).toBeGreaterThan(0);
  });
});
