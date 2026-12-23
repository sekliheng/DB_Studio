import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

// Needs the MongoDB and Redis containers of `pnpm db:up`.
let app: FastifyInstance;
let cookie: string;
let viewer: string;
let mongo: string;
let redis: string;

async function api(method: 'GET' | 'POST', url: string, payload?: unknown, as = cookie) {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: { cookie: as },
    payload: payload as Record<string, unknown> | undefined,
  });
}
const create = async (payload: object) => {
  const r = await api('POST', '/connections', payload);
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};
const MONGO = {
  name: 'mongo',
  engine: 'mongodb',
  host: '127.0.0.1',
  port: 27018,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'shop',
};
const REDIS = { name: 'redis', engine: 'redis', host: '127.0.0.1', port: 16379 };
const ref = { database: 'dbs_api', collection: 'docs' };
const database = 'db14';

const change = (c: object, opts: object = { execute: true, confirm: true }, id = mongo) =>
  api('POST', `/connections/${id}/mongo/change`, { change: { ...ref, ...c }, ...opts });

async function upload(name: string, text: string): Promise<string> {
  const r = await app.inject({
    method: 'PUT',
    url: `/api/files?name=${name}`,
    headers: { cookie, 'content-type': 'application/octet-stream' },
    payload: Buffer.from(text),
  });
  return r.json().file.id as string;
}
async function runJob(job: object) {
  const r = await api('POST', '/jobs', job);
  expect(r.statusCode, r.body).toBe(202);
  for (;;) {
    const j = (await api('GET', `/jobs/${r.json().job.id}`)).json().job;
    if (j.finishedAt) return j;
    await new Promise((ok) => setTimeout(ok, 50));
  }
}

beforeAll(async () => {
  app = await testApp();
  const admin = await register(app, 'nosql@example.com');
  cookie = admin.cookie;
  mongo = await create(MONGO);
  redis = await create(REDIS);
  await change({ kind: 'dropCollection' });
  viewer = (await register(app, 'viewer@example.com')).cookie;
});
afterAll(async () => {
  await change({ kind: 'dropCollection' });
  await api('POST', `/connections/${redis}/redis/command`, {
    database,
    command: 'FLUSHDB',
    confirm: true,
  });
  await app.close();
});

describe('MongoDB API', () => {
  it('lists collections through the shared metadata routes', async () => {
    const r = await api('GET', `/connections/${mongo}/meta/objects?database=shop&type=collection`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.body).toContain('customers');
  });

  it('previews a change, runs it, and records it', async () => {
    const docs = [{ _id: 1, a: 'x' }];
    const p = await change({ kind: 'insert', docs }, {});
    expect(p.json()).toEqual({
      statements: ['db.getCollection("docs").insertOne({\n  _id: 1,\n  a: "x"\n})'],
      destructive: false,
      executed: false,
    });
    const r = await change({ kind: 'insert', docs }, { execute: true });
    expect(r.json()).toMatchObject({ executed: true, affected: 1 });
    const found = await api('POST', `/connections/${mongo}/mongo/find`, {
      ...ref,
      filter: { a: 'x' },
    });
    expect(found.json().docs).toEqual([{ id: '{"_id":{"$numberInt":"1"}}', doc: docs[0] }]);
    const h = (await api('GET', `/history?connectionId=${mongo}`)).body;
    expect(h).toContain('insertOne');
    expect(h).toContain('.find({ a: \\"x\\" })');
  });

  it('requires confirmation to delete and to run $out', async () => {
    const del = { kind: 'delete', ids: ['{"_id":{"$numberInt":"1"}}'] };
    expect((await change(del, { execute: true })).statusCode).toBe(409);
    const out = { ...ref, pipeline: [{ $match: {} }, { $out: 'docs_copy' }] };
    const r = await api('POST', `/connections/${mongo}/mongo/aggregate`, out);
    expect(r.json().error.code).toBe('CONFIRMATION_REQUIRED');
    expect((await change(del)).json().affected).toBe(1);
  });

  it('refuses writes on read-only connections and to people without access', async () => {
    const ro = await create({ ...MONGO, name: 'ro', readOnly: true });
    expect((await change({ kind: 'insert', docs: [{}] }, undefined, ro)).json().error.code).toBe(
      'READ_ONLY',
    );
    const out = { ...ref, pipeline: [{ $out: 'x' }], confirm: true };
    expect((await api('POST', `/connections/${ro}/mongo/aggregate`, out)).json().error.code).toBe(
      'READ_ONLY',
    );
    expect((await api('POST', `/connections/${mongo}/mongo/find`, ref, viewer)).statusCode).toBe(
      404,
    );
    expect((await api('POST', `/connections/${redis}/mongo/find`, ref)).statusCode).toBe(400);
  });

  it('exports and imports JSON and CSV', async () => {
    const text =
      '[{"_id":{"$oid":"65a000000000000000000001"},"n":1,"at":{"$date":"2024-01-01T00:00:00Z"},"tags":["a","b"]},\n' +
      '{"_id":{"$oid":"65a000000000000000000002"},"n":2.5,"name":"q\\"uote, x"}]';
    const spec = { ...ref, connectionId: mongo };
    const job = await runJob({
      kind: 'mongoImport',
      spec: { ...spec, format: 'json', fileId: await upload('a.json', text) },
    });
    expect(job).toMatchObject({ status: 'succeeded', done: 2 });

    const file = async (format: string) => {
      const j = await runJob({ kind: 'mongoExport', spec: { ...spec, format, sort: { _id: 1 } } });
      expect(j.status, JSON.stringify(j.error)).toBe('succeeded');
      return (await api('GET', `/files/${j.file.id}`)).body;
    };
    expect(JSON.parse(await file('json'))).toEqual(
      JSON.parse(text.replace('00:00Z', '00:00.000Z')),
    );
    const csv = await file('csv');
    expect(csv).toBe(
      '_id,n,at,tags,name\n' +
        '65a000000000000000000001,1,2024-01-01T00:00:00.000Z,"[""a"",""b""]",\n' +
        '65a000000000000000000002,2.5,,,"q""uote, x"\n',
    );
    await change({ kind: 'dropCollection' });
    await runJob({
      kind: 'mongoImport',
      spec: { ...spec, format: 'csv', fileId: await upload('a.csv', csv) },
    });
    expect(await file('csv')).toBe(csv);

    // The same file again: every document is a duplicate.
    const dup = await runJob({
      kind: 'mongoImport',
      spec: { ...spec, format: 'csv', fileId: await upload('a.csv', csv) },
    });
    expect(dup).toMatchObject({ status: 'failed', done: 0, failed: 2 });
  });
});

describe('Redis API', () => {
  const post = (path: string, body: object, id = redis) =>
    api('POST', `/connections/${id}/redis/${path}`, { database, ...body });

  it('changes, reads and scans keys', async () => {
    const set = { change: { kind: 'set', key: 'api:a', value: '1' } };
    expect((await post('change', set)).json()).toMatchObject({
      statements: ['SET api:a 1 KEEPTTL'],
      executed: false,
    });
    expect((await post('change', { ...set, execute: true })).statusCode).toBe(200);
    expect((await post('get', { key: 'api:a' })).json()).toMatchObject({
      type: 'string',
      value: '1',
    });
    expect((await post('scan', { match: 'api:*' })).json().keys).toEqual([
      { key: 'api:a', type: 'string', ttl: -1 },
    ]);
    const del = { change: { kind: 'delete', keys: ['api:a'] }, execute: true };
    expect((await post('change', del)).statusCode).toBe(409);
    expect((await post('change', { ...del, confirm: true })).statusCode).toBe(200);
  });

  it('keeps databases apart and guards the console', async () => {
    await post('command', { command: 'SET only14 1' });
    const other = await api('POST', `/connections/${redis}/redis/command`, {
      database: 'db13',
      command: 'GET only14',
    });
    expect(other.json().text).toBe('(nil)');
    expect((await post('command', { command: 'FLUSHDB' })).statusCode).toBe(409);
    const ro = await create({ ...REDIS, name: 'ro', readOnly: true });
    expect((await post('command', { command: 'SET a 1' }, ro)).json().error.code).toBe('READ_ONLY');
    expect((await post('command', { command: 'GET only14' }, ro)).json().text).toBe('"1"');
  });

  it('serves the monitor', async () => {
    const r = await api('GET', `/connections/${redis}/monitor/processes`);
    expect(r.json().processes.length).toBeGreaterThan(0);
    const kill = await api('POST', `/connections/${redis}/monitor/kill`, {
      id: '5',
      execute: false,
    });
    expect(kill.json().statements).toEqual(['CLIENT KILL ID 5']);
  });
});
