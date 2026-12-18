import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { cookieFrom, register, testApp } from '../test/helpers.js';

let app: FastifyInstance;
afterEach(async () => app?.close());

describe('auth', () => {
  it('reports setup state and health', async () => {
    app = await testApp();
    expect((await app.inject('/api/health')).json()).toMatchObject({
      status: 'ok',
      appDb: 'pglite',
    });
    expect((await app.inject('/api/auth/config')).json()).toEqual({
      registrationOpen: true,
      needsSetup: true,
      desktop: false,
    });
  });

  it('first user becomes admin, later users developers', async () => {
    app = await testApp();
    const a = await register(app, 'admin@example.com');
    const b = await register(app, 'dev@example.com');
    expect(a.body.user.role).toBe('admin');
    expect(b.body.user.role).toBe('developer');
  });

  it('sets an httpOnly SameSite=Strict cookie and never returns the hash', async () => {
    app = await testApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'a@example.com', password: 'correct horse battery', displayName: 'A' },
    });
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(res.body).not.toMatch(/argon2|passwordHash|correct horse/);
  });

  it('logs in, resolves /me, logs out', async () => {
    app = await testApp();
    await register(app, 'a@example.com');
    const bad = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'a@example.com', password: 'wrong password' },
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('INVALID_CREDENTIALS');

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'A@Example.com', password: 'correct horse battery' },
    });
    expect(login.statusCode).toBe(200);
    const cookie = cookieFrom(login);
    const me = await app.inject({ url: '/api/auth/me', headers: { cookie } });
    expect(me.json().user.email).toBe('a@example.com');

    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect((await app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('rejects duplicates and invalid bodies with readable errors', async () => {
    app = await testApp();
    await register(app, 'a@example.com');
    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'a@example.com', password: 'correct horse battery', displayName: 'A' },
    });
    expect(dup.statusCode).toBe(409);
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'nope', password: 'x', displayName: '' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('closes registration after setup when ALLOW_REGISTRATION=false', async () => {
    app = await testApp({ ALLOW_REGISTRATION: 'false' });
    await register(app, 'admin@example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'b@example.com', password: 'correct horse battery', displayName: 'B' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('REGISTRATION_CLOSED');
  });

  it('rejects non-JSON bodies', async () => {
    app = await testApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'text/plain' },
      payload: '{"email":"a@example.com","password":"x"}',
    });
    expect(res.statusCode).toBe(415);
  });

  it('rate-limits login attempts', async () => {
    app = await testApp();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'x@example.com', password: 'y' },
        })
      ).statusCode;
    }
    expect(last).toBe(429);
  });
});
