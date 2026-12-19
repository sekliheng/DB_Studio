import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AiEvent } from '@dbstudio/shared';
import { appSettings } from '../db/schema.js';
import { register, testApp } from '../test/helpers.js';

let app: FastifyInstance;
let cookie: string;
let conn: string;
let fake: Server;
let base: string;
/** What the fake provider received, and how it answers. */
let seen: { url: string; headers: Record<string, unknown>; body: string }[] = [];
let mode: 'ok' | 'cut' | 'refuse' | 'denied' = 'ok';

const sse = (events: object[], named: boolean) =>
  events
    .map(
      (e) =>
        `${named ? `event: ${(e as { type: string }).type}\n` : ''}data: ${JSON.stringify(e)}\n\n`,
    )
    .join('');

const claude = () => {
  const stop = { ok: 'end_turn', cut: 'max_tokens', refuse: 'refusal', denied: '' }[mode];
  return sse(
    [
      {
        type: 'message_start',
        message: {
          id: 'm',
          type: 'message',
          role: 'assistant',
          model: 'x',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello ' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'you' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 2 } },
      { type: 'message_stop' },
    ],
    true,
  );
};
const chat = () =>
  sse(
    [
      { choices: [{ delta: { content: 'Hello ' } }] },
      { choices: [{ delta: { content: 'you' } }] },
      { choices: [{ delta: {}, finish_reason: mode === 'cut' ? 'length' : 'stop' }] },
    ],
    false,
  ) + 'data: [DONE]\n\n';

const put = (ai: object | null) =>
  app.inject({ method: 'PUT', url: '/api/admin/ai', headers: { cookie }, payload: { ai } });
const ask = async (body: object) => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/ai/ask',
    headers: { cookie },
    payload: { connectionId: conn, database: 'dbstudio', schema: 'shop', ...body },
  });
  if (res.statusCode !== 200) return { status: res.statusCode, events: [] as AiEvent[], text: '' };
  const events = res.body
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as AiEvent);
  return {
    status: 200,
    events,
    text: events.map((e) => (e.type === 'text' ? e.text : '')).join(''),
  };
};

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ url: req.url!, headers: req.headers, body });
      if (mode === 'denied') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { type: 'authentication_error', message: 'bad key' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(req.url!.includes('/chat/completions') ? chat() : claude());
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  app = await testApp();
  cookie = (await register(app, 'admin@example.com')).cookie;
  const res = await app.inject({
    method: 'POST',
    url: '/api/connections',
    headers: { cookie },
    payload: {
      name: 'PG',
      engine: 'postgres',
      host: '127.0.0.1',
      port: 15432,
      username: 'dbstudio',
      password: 'dbstudio_pw',
      database: 'dbstudio',
    },
  });
  conn = res.json().id;
});
afterAll(async () => {
  await app.close();
  fake.close();
});
beforeEach(() => {
  seen = [];
  mode = 'ok';
});

describe('AI assistant', () => {
  it('is off until an admin sets it up, and keeps the key secret', async () => {
    const status = () => app.inject({ url: '/api/ai', headers: { cookie } });
    expect((await status()).json()).toEqual({ enabled: false });
    expect((await ask({ task: 'write', question: 'x' })).status).toBe(400);
    expect((await put({ provider: 'anthropic', model: 'm', baseUrl: base })).statusCode).toBe(400);

    const saved = await put({ provider: 'anthropic', model: 'm', baseUrl: base, apiKey: 'sk-1' });
    expect(saved.json().ai).toEqual({
      provider: 'anthropic',
      model: 'm',
      baseUrl: base,
      hasKey: true,
    });
    expect(JSON.stringify(await app.db.select().from(appSettings))).not.toContain('sk-1');
    expect((await status()).body).not.toContain(base);
    // The stored key is never sent to a new address.
    expect(
      (await put({ provider: 'anthropic', model: 'm', baseUrl: 'http://other.example' }))
        .statusCode,
    ).toBe(400);
  });

  it('streams answers from Claude, with the schema but no data', async () => {
    await put({ provider: 'anthropic', model: 'claude-opus-5-5', baseUrl: base, apiKey: 'sk-1' });
    const r = await ask({
      task: 'optimize',
      sql: 'SELECT * FROM products',
      history: [
        { role: 'user', text: 'before' },
        { role: 'assistant', text: 'answer' },
      ],
    });
    expect(r.text).toBe('Hello you');
    expect(r.events.at(-1)).toEqual({ type: 'done', truncated: false, partialSchema: false });
    const [call] = seen;
    expect(call!.headers).toMatchObject({ authorization: 'Bearer sk-1' });
    const body = JSON.parse(call!.body);
    expect(body).toMatchObject({ model: 'claude-opus-5-5', stream: true });
    expect(body.messages).toHaveLength(3);
    expect(JSON.stringify(body.system)).toContain('products(');
    expect(body.messages[2].content).toContain('Execution plan');

    mode = 'cut';
    expect((await ask({ task: 'write', question: 'x' })).events.at(-1)).toMatchObject({
      truncated: true,
    });
    mode = 'refuse';
    expect((await ask({ task: 'write', question: 'x' })).events.at(-1)).toMatchObject({
      type: 'error',
      message: expect.stringContaining('declined'),
    });
    mode = 'denied';
    expect((await ask({ task: 'write', question: 'x' })).events).toEqual([
      { type: 'error', message: expect.stringContaining('refused the API key') },
    ]);
  });

  it('works with an OpenAI-compatible server without a key', async () => {
    await put(null);
    await put({ provider: 'openai', model: 'local', baseUrl: `${base}/v1/` });
    const r = await ask({ task: 'write', question: 'count products' });
    expect(r.text).toBe('Hello you');
    expect(seen[0]!.url).toBe('/v1/chat/completions');
    expect(seen[0]!.headers.authorization).toBeUndefined();
    mode = 'cut';
    expect((await ask({ task: 'write', question: 'x' })).events.at(-1)).toMatchObject({
      truncated: true,
    });
    mode = 'denied';
    expect((await ask({ task: 'write', question: 'x' })).events[0]).toMatchObject({
      type: 'error',
      message: expect.stringContaining('bad key'),
    });
  });

  it('respects the network policy', async () => {
    await put({ provider: 'openai', model: 'm', baseUrl: 'http://169.254.169.254/v1' });
    expect((await ask({ task: 'write', question: 'x' })).status).toBe(403);
  });
});
