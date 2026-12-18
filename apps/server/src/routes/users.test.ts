import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { register, testApp } from '../test/helpers.js';

let app: FastifyInstance;
afterEach(async () => app?.close());

describe('user admin', () => {
  it('only admins can list users and change roles', async () => {
    app = await testApp();
    const admin = await register(app, 'admin@example.com');
    const dev = await register(app, 'dev@example.com');

    expect(
      (await app.inject({ url: '/api/users', headers: { cookie: dev.cookie } })).statusCode,
    ).toBe(403);
    expect((await app.inject({ url: '/api/users' })).statusCode).toBe(401);

    const list = await app.inject({ url: '/api/users', headers: { cookie: admin.cookie } });
    expect(list.json().users).toHaveLength(2);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/users/${dev.body.user.id}/role`,
      headers: { cookie: admin.cookie },
      payload: { role: 'viewer' },
    });
    expect(res.json().user.role).toBe('viewer');

    const self = await app.inject({
      method: 'PATCH',
      url: `/api/users/${admin.body.user.id}/role`,
      headers: { cookie: admin.cookie },
      payload: { role: 'viewer' },
    });
    expect(self.statusCode).toBe(409);
  });
});
