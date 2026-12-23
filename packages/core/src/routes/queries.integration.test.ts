import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ServerMessage } from '@dbstudio/shared';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up`.
let app: FastifyInstance;
let cookie: string;
let pgId: string;
let ws: Awaited<ReturnType<FastifyInstance['injectWS']>>;
const inbox: ServerMessage[] = [];

beforeAll(async () => {
  app = await testApp();
  cookie = (await register(app, 'admin@example.com')).cookie;
  const res = await app.inject({
    method: 'POST',
    url: '/api/connections',
    headers: { cookie },
    payload: {
      name: 'pg',
      engine: 'postgres',
      host: '127.0.0.1',
      port: 15432,
      username: 'dbstudio',
      password: 'dbstudio_pw',
      database: 'dbstudio',
    },
  });
  pgId = res.json().id;
  ws = await app.injectWS('/ws', { headers: { cookie } });
  ws.on('message', (m) => inbox.push(JSON.parse(String(m)) as ServerMessage));
});
afterAll(async () => {
  ws?.terminate();
  await app?.close();
});

let n = 0;
async function run(sql: string, extra: Record<string, unknown> = {}) {
  const runId = `r${++n}`;
  ws.send(
    JSON.stringify({
      type: 'query.run',
      runId,
      connectionId: pgId,
      sessionKey: 'tab1',
      sql,
      ...extra,
    }),
  );
  const end = await new Promise<ServerMessage>((resolve) => {
    const t = setInterval(() => {
      const m = inbox.find(
        (x) =>
          'runId' in x &&
          x.runId === runId &&
          (x.type === 'query.done' || x.type === 'query.confirm'),
      );
      if (m) {
        clearInterval(t);
        resolve(m);
      }
    }, 10);
  });
  return { end, msgs: inbox.filter((x) => 'runId' in x && x.runId === runId) };
}

describe('SQL editor over WebSocket (postgres)', () => {
  it('runs several statements and streams each result set', async () => {
    const { end, msgs } = await run(
      'select 1 as a; select id from shop.big_events where id <= 1200 order by id',
    );
    expect(end).toMatchObject({ type: 'query.done', executed: 2, failed: 0 });
    const done = msgs.filter((m) => m.type === 'query.statementDone');
    expect(done.map((m) => m.type === 'query.statementDone' && m.rowCount)).toEqual([1, 1200]);
    const batches = msgs.filter((m) => m.type === 'query.rows' && m.index === 1);
    expect(batches.length).toBe(3);
  });

  it('caps rows at maxRows and marks the result truncated', async () => {
    const { msgs } = await run('select * from shop.big_events', { maxRows: 2000 });
    const done = msgs.find((m) => m.type === 'query.statementDone');
    expect(done).toMatchObject({ rowCount: 2000, truncated: true });
  });

  it('reports errors with code, statement and offset, and stops on error', async () => {
    const { end, msgs } = await run('select 1;\nselect nope from shop.customers;\nselect 3');
    expect(end).toMatchObject({ executed: 2, failed: 1 });
    const err = msgs.find((m) => m.type === 'query.error');
    expect(err).toMatchObject({
      index: 1,
      offset: 10,
      error: { code: 'DB_ERROR', dbError: { code: '42703' } },
    });
  });

  it('asks for confirmation before destructive statements', async () => {
    const { end } = await run('create temp table t1 (id int); delete from t1');
    expect(end).toMatchObject({
      type: 'query.confirm',
      items: [{ index: 1, reasons: ['deleteWithoutWhere'] }],
    });
    const again = await run('create temp table t1 (id int); delete from t1', { confirmed: true });
    expect(again.end).toMatchObject({ type: 'query.done', failed: 0 });
  });

  it('keeps transactions per tab and reports them', async () => {
    const { end } = await run('begin; create temp table t2 (id int)');
    expect(end).toMatchObject({ inTransaction: true });
    const requestId = 'tx1';
    ws.send(
      JSON.stringify({
        type: 'tx',
        action: 'rollback',
        requestId,
        connectionId: pgId,
        sessionKey: 'tab1',
      }),
    );
    await expect
      .poll(() => inbox.find((m) => m.type === 'tx.result' && m.requestId === requestId))
      .toMatchObject({
        inTransaction: false,
      });
  });

  it('cancels a running query', async () => {
    const runId = 'cancel-me';
    ws.send(
      JSON.stringify({
        type: 'query.run',
        runId,
        connectionId: pgId,
        sessionKey: 'tab2',
        sql: 'select pg_sleep(20)',
      }),
    );
    await expect
      .poll(() => inbox.find((m) => m.type === 'query.statement' && m.runId === runId))
      .toBeTruthy();
    ws.send(JSON.stringify({ type: 'query.cancel', runId }));
    await expect
      .poll(() => inbox.find((m) => m.type === 'query.done' && m.runId === runId), {
        timeout: 5000,
      })
      .toMatchObject({ cancelled: true });
  });

  it('honours a cancel sent right after run, before the run has started', async () => {
    const runId = 'cancel-early';
    ws.send(
      JSON.stringify({
        type: 'query.run',
        runId,
        connectionId: pgId,
        sessionKey: 'tab3',
        sql: 'select pg_sleep(20)',
      }),
    );
    ws.send(JSON.stringify({ type: 'query.cancel', runId }));
    await expect
      .poll(() => inbox.find((m) => m.type === 'query.done' && m.runId === runId), {
        timeout: 5000,
      })
      .toMatchObject({ cancelled: true });
  });

  it('records history, saves queries, explains and lists columns', async () => {
    const h = await app.inject({ url: '/api/history?search=big_events', headers: { cookie } });
    expect(h.json().entries.length).toBeGreaterThan(0);

    const saved = await app.inject({
      method: 'POST',
      url: '/api/saved-queries',
      headers: { cookie },
      payload: { name: 'Top customers', folder: 'Reports', sql: 'select 1', connectionId: pgId },
    });
    expect(saved.statusCode).toBe(201);
    const list = await app.inject({
      url: `/api/saved-queries?connectionId=${pgId}`,
      headers: { cookie },
    });
    expect(list.json().queries).toHaveLength(1);

    const explain = await app.inject({
      method: 'POST',
      url: `/api/connections/${pgId}/explain`,
      headers: { cookie },
      payload: { sql: 'select * from shop.orders where id = 5' },
    });
    expect(explain.json().plan.root.operation).toMatch(/Index Scan|Seq Scan/);

    const cols = await app.inject({
      url: `/api/connections/${pgId}/meta/columns?schema=shop`,
      headers: { cookie },
    });
    expect(cols.json().tables.find((t: { name: string }) => t.name === 'orders')).toBeTruthy();

    const snippets = await app.inject({ url: '/api/snippets', headers: { cookie } });
    expect(snippets.json().snippets.length).toBeGreaterThan(5);
  });
});
