import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MongoChange } from '@dbstudio/shared';
import { createMongoDriver } from '../mongodb/index.js';
import type { DriverSession } from '../types.js';
import { TEST_DBS } from './env.js';

const driver = createMongoDriver();
const ops = driver.mongo!;
const ref = { database: 'dbs_it', collection: 'things' };
const all = { ...ref, filter: {}, skip: 0, limit: 50 };

describe('MongoDB (integration)', () => {
  let s: DriverSession;
  const apply = (c: MongoChange) => ops.applyChange(s, c);
  const drop = () => apply({ ...ref, kind: 'dropCollection' }).catch(() => undefined);
  beforeAll(async () => {
    s = await driver.connect(TEST_DBS.mongodb);
    await drop();
  });
  afterAll(async () => {
    await drop();
    await s?.close();
  });

  it('reports the server and lists databases and collections', async () => {
    expect((await driver.getServerInfo(s)).version).toMatch(/^MongoDB 7\./);
    expect(await driver.listDatabases(s)).toContain('shop');
    const list = await driver.listObjects(s, { database: 'shop' }, 'collection');
    expect(list.find((c) => c.name === 'customers')).toMatchObject({ rowCount: 500 });
    const ddl = await driver.getDDL(s, { type: 'collection', database: 'shop', name: 'customers' });
    expect(ddl).toContain('db.createCollection("customers"');
    expect(ddl).toContain('createIndex({ country: 1, vip: -1 }');
  });

  it('refuses a wrong password with the server message', async () => {
    await expect(driver.connect({ ...TEST_DBS.mongodb, password: 'nope' })).rejects.toThrow(
      /Authentication failed/,
    );
  });

  it('finds with filter, projection, sort and paging', async () => {
    const q = {
      database: 'shop',
      collection: 'customers',
      filter: { country: 'DE', createdAt: { $gte: { $date: '2023-02-01T00:00:00Z' } } },
      projection: { email: 1 },
      sort: { _id: -1 },
      skip: 1,
      limit: 2,
    };
    const r = await ops.find(s, q);
    expect(r.docs).toHaveLength(2);
    expect(r.hasMore).toBe(true);
    expect(Object.keys(r.docs[0]!.doc)).toEqual(['_id', 'email']);
    expect(Number(r.docs[0]!.doc._id)).toBeGreaterThan(Number(r.docs[1]!.doc._id));
    expect(await ops.count(s, { ...q, filter: {} })).toBe(500);
  });

  it('aggregates, and recognizes pipelines that write', async () => {
    const r = await ops.aggregate(s, {
      database: 'shop',
      collection: 'orders',
      pipeline: [{ $group: { _id: '$status', n: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      limit: 10,
    });
    expect(r.docs.map((d) => d.doc)).toEqual([
      { _id: 'cancelled', n: 750 },
      { _id: 'paid', n: 750 },
      { _id: 'pending', n: 750 },
      { _id: 'shipped', n: 750 },
    ]);
    expect(ops.pipelineWrites([{ $match: {} }])).toBe(false);
    expect(ops.pipelineWrites([{ $match: {} }, { $out: 'x' }])).toBe(true);
  });

  it('edits only changed fields, keeps number types and detects conflicts', async () => {
    await apply({
      ...ref,
      kind: 'insert',
      docs: [
        {
          _id: 1,
          price: { $numberDouble: '5.0' },
          big: { $numberLong: '9007199254740993' },
          n: { $numberLong: '7' },
          at: { $date: '2024-01-02T03:04:05.000Z' },
          gone: true,
        },
      ],
    });
    const [d] = (await ops.find(s, all)).docs;
    expect(d!.doc).toEqual({
      _id: 1,
      price: 5,
      big: { $numberLong: '9007199254740993' },
      n: 7,
      at: { $date: '2024-01-02T03:04:05.000Z' },
      gone: true,
    });
    const { gone: _gone, ...rest } = d!.doc;
    const change: MongoChange = {
      ...ref,
      kind: 'update',
      id: d!.id!,
      before: d!.doc,
      after: { ...rest, price: 6, n: 8, dotless: { a: [1] } },
    };
    expect(ops.buildChange(change)[0]).toMatch(/updateOne\(\{ _id: 1 \}, \{\n {2}\$set: \{/);
    expect(await apply(change)).toBe(1);
    const types = await ops.aggregate(s, {
      ...ref,
      pipeline: [
        { $project: { _id: 0, p: { $type: '$price' }, n: { $type: '$n' }, b: { $type: '$big' } } },
      ],
      limit: 1,
    });
    expect(types.docs[0]!.doc).toEqual({ p: 'double', n: 'long', b: 'long' });
    // The same edit again starts from an outdated document.
    await expect(apply(change)).rejects.toMatchObject({ code: 'ROW_CONFLICT' });
  });

  it('replaces documents whose field names update operators cannot address', async () => {
    const [d] = (await ops.find(s, all)).docs;
    const change: MongoChange = {
      ...ref,
      kind: 'update',
      id: d!.id!,
      before: d!.doc,
      after: { ...d!.doc, 'a.b': 1 },
    };
    expect(ops.buildChange(change)[0]).toContain('replaceOne');
    await apply(change);
    expect((await ops.find(s, all)).docs[0]!.doc).toMatchObject({ 'a.b': 1, price: 6 });
  });

  it('manages indexes and reports batch errors', async () => {
    await apply({
      ...ref,
      kind: 'createIndex',
      keys: { price: -1 },
      options: { name: 'ix_p', unique: true },
    });
    expect(await ops.listIndexes(s, ref)).toContainEqual(
      expect.objectContaining({ name: 'ix_p', keys: { price: -1 }, unique: true }),
    );
    const r = await ops.insertBatch(s, ref, [
      { _id: 2, price: 1 },
      { _id: 2, price: 2 },
      { _id: 3, price: 3 },
    ]);
    expect(r.inserted).toBe(2);
    expect(r.errors[0]).toMatch(/duplicate key/);
    await apply({ ...ref, kind: 'dropIndex', name: 'ix_p' });
    expect(await ops.listIndexes(s, ref)).toHaveLength(1);
    const ids = (await ops.find(s, all)).docs.map((d) => d.id!);
    expect(await apply({ ...ref, kind: 'delete', ids })).toBe(3);
  });

  it('analyzes field types', async () => {
    const r = await ops.analyze(s, { database: 'shop', collection: 'customers' }, 500);
    expect(r.sampled).toBe(500);
    const by = new Map(r.fields.map((f) => [f.path, f]));
    expect(by.get('address.city')).toMatchObject({
      count: 100,
      types: [{ type: 'String', count: 100 }],
    });
    expect(by.get('createdAt')!.types[0]!.type).toBe('Date');
    expect(by.has('tags[]')).toBe(true);
  });

  it('monitors the server and refuses SQL', async () => {
    const m = driver.monitor!;
    expect((await m.listProcesses(s)).some((p) => p.self)).toBe(true);
    expect((await m.getStatus(s)).connections).toBeGreaterThan(0);
    expect(m.buildKill('12', { queryOnly: false })).toEqual([
      'db.adminCommand({ killOp: 1, op: 12 })',
    ]);
    expect(() => m.buildKill('1 }); x(', { queryOnly: false })).toThrow(/Invalid/);
    await expect(s.query('SELECT 1')).rejects.toThrow(/not supported for MongoDB/);
  });
});
