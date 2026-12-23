import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

let app: FastifyInstance;
afterEach(async () => app?.close());

describe('websocket', () => {
  it('closes unauthenticated sockets and answers ping for signed-in users', async () => {
    app = await testApp();
    const anon = await app.injectWS('/ws');
    const code = await new Promise<number>((r) => anon.on('close', (c) => r(c)));
    expect(code).toBe(4401);

    const { cookie } = await register(app, 'a@example.com');
    const ws = await app.injectWS('/ws', { headers: { cookie } });
    const messages: unknown[] = [];
    const pong = new Promise<void>((resolve) =>
      ws.on('message', (m) => {
        const msg = JSON.parse(String(m));
        messages.push(msg);
        if (msg.type === 'pong') resolve();
      }),
    );
    ws.send(JSON.stringify({ type: 'ping', id: '1' }));
    await pong;
    expect(messages.at(-1)).toMatchObject({ type: 'pong', id: '1' });
    ws.terminate();
  });
});
