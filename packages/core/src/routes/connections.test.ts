import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { connections } from '../db/schema.js';
import { register, testApp } from '../test/helpers.js';

let app: FastifyInstance;
afterEach(async () => app?.close());

const pgInput = {
  name: 'Local PG',
  engine: 'postgres',
  host: '127.0.0.1',
  port: 15432,
  username: 'dbstudio',
  password: 'super-secret-pw',
  database: 'dbstudio',
  ssl: { mode: 'require', ca: '-----BEGIN CERTIFICATE-----x', key: 'PRIVATE-KEY-MATERIAL' },
  ssh: {
    enabled: true,
    host: 'bastion',
    username: 'ops',
    authType: 'key',
    privateKey: 'SSH-PRIVATE-KEY',
    passphrase: 'kp',
  },
};

async function setup() {
  app = await testApp();
  const admin = await register(app, 'admin@example.com');
  return admin.cookie;
}

describe('connections API', () => {
  it('creates a connection and never returns secrets', async () => {
    const cookie = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/connections',
      headers: { cookie },
      payload: pgInput,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      name: 'Local PG',
      hasPassword: true,
      ssl: { mode: 'require', hasCa: true, hasKey: true, hasCert: false },
      ssh: {
        enabled: true,
        host: 'bastion',
        authType: 'key',
        hasPrivateKey: true,
        hasPassphrase: true,
      },
    });
    for (const secret of [
      'super-secret-pw',
      'PRIVATE-KEY-MATERIAL',
      'SSH-PRIVATE-KEY',
      'BEGIN CERTIFICATE',
    ]) {
      expect(res.body).not.toContain(secret);
      const list = await app.inject({ url: '/api/connections', headers: { cookie } });
      expect(list.body).not.toContain(secret);
    }
  });

  it('stores secrets encrypted at rest, bound to the connection id', async () => {
    const cookie = await setup();
    const { id } = (
      await app.inject({
        method: 'POST',
        url: '/api/connections',
        headers: { cookie },
        payload: pgInput,
      })
    ).json();
    const [row] = await app.db.select().from(connections).where(eq(connections.id, id));
    expect(row!.secrets).toMatch(/^v1:/);
    expect(row!.secrets).not.toContain('super-secret-pw');
    expect(JSON.stringify(row!.settings)).not.toContain('super-secret-pw');
    expect(app.connections.decryptSecrets(row!).password).toBe('super-secret-pw');
    expect(() => app.secrets.decrypt(row!.secrets!, 'another-id')).toThrow();
  });

  it('keeps, replaces and clears secrets on update', async () => {
    const cookie = await setup();
    const { id } = (
      await app.inject({
        method: 'POST',
        url: '/api/connections',
        headers: { cookie },
        payload: pgInput,
      })
    ).json();
    const put = (payload: object) =>
      app.inject({ method: 'PUT', url: `/api/connections/${id}`, headers: { cookie }, payload });
    const base = {
      ...pgInput,
      password: undefined,
      ssl: { mode: 'require' },
      ssh: { ...pgInput.ssh, privateKey: undefined, passphrase: undefined },
    };

    expect((await put({ ...base, name: 'Renamed' })).json()).toMatchObject({
      name: 'Renamed',
      hasPassword: true,
      ssl: { hasCa: true },
      ssh: { hasPrivateKey: true },
    });
    expect(
      (await put({ ...base, password: null, ssl: { mode: 'require', ca: null } })).json(),
    ).toMatchObject({ hasPassword: false, ssl: { hasCa: false, hasKey: true } });
    expect((await put({ ...base, savePassword: false, password: 'x' })).json()).toMatchObject({
      savePassword: false,
      hasPassword: false,
    });
  });

  it('duplicates, reorders into groups and deletes', async () => {
    const cookie = await setup();
    const a = (
      await app.inject({
        method: 'POST',
        url: '/api/connections',
        headers: { cookie },
        payload: pgInput,
      })
    ).json();
    const copy = (
      await app.inject({
        method: 'POST',
        url: `/api/connections/${a.id}/duplicate`,
        headers: { cookie },
      })
    ).json();
    expect(copy).toMatchObject({
      name: 'Local PG (copy)',
      hasPassword: true,
      ssh: { hasPrivateKey: true },
    });

    const group = (
      await app.inject({
        method: 'POST',
        url: '/api/connection-groups',
        headers: { cookie },
        payload: { name: 'Staging' },
      })
    ).json();
    const order = await app.inject({
      method: 'PUT',
      url: '/api/connections/order',
      headers: { cookie },
      payload: {
        connections: [
          { id: copy.id, groupId: group.id, sortOrder: 0 },
          { id: a.id, groupId: null, sortOrder: 1 },
        ],
      },
    });
    expect(order.statusCode).toBe(204);
    const list = (await app.inject({ url: '/api/connections', headers: { cookie } })).json();
    expect(list.groups).toEqual([{ id: group.id, name: 'Staging', sortOrder: 0 }]);
    expect(
      list.connections.map((c: { id: string; groupId: string | null }) => [c.id, c.groupId]),
    ).toEqual([
      [copy.id, group.id],
      [a.id, null],
    ]);

    await app.inject({
      method: 'DELETE',
      url: `/api/connection-groups/${group.id}`,
      headers: { cookie },
    });
    const after = (
      await app.inject({ url: `/api/connections/${copy.id}`, headers: { cookie } })
    ).json();
    expect(after.groupId).toBeNull();

    expect(
      (await app.inject({ method: 'DELETE', url: `/api/connections/${a.id}`, headers: { cookie } }))
        .statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ url: `/api/connections/${a.id}`, headers: { cookie } })).statusCode,
    ).toBe(404);
  });

  it('isolates connections between users and blocks viewers from creating', async () => {
    const cookie = await setup();
    const { id } = (
      await app.inject({
        method: 'POST',
        url: '/api/connections',
        headers: { cookie },
        payload: pgInput,
      })
    ).json();
    const other = await register(app, 'other@example.com');
    expect(
      (await app.inject({ url: `/api/connections/${id}`, headers: { cookie: other.cookie } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ url: '/api/connections', headers: { cookie: other.cookie } })).json()
        .connections,
    ).toEqual([]);

    await app.inject({
      method: 'PATCH',
      url: `/api/users/${other.body.user.id}/role`,
      headers: { cookie },
      payload: { role: 'viewer' },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/connections',
      headers: { cookie: other.cookie },
      payload: pgInput,
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses cloud metadata addresses by default and honours admin policy', async () => {
    const cookie = await setup();
    const test = (host: string) =>
      app.inject({
        method: 'POST',
        url: '/api/connections/test',
        headers: { cookie },
        payload: { name: 't', engine: 'postgres', host, port: 5432, username: 'x' },
      });
    for (const host of ['169.254.169.254', '::ffff:169.254.169.254']) {
      const res = await test(host);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('NETWORK_BLOCKED');
    }

    const policy = await app.inject({ url: '/api/admin/network-policy', headers: { cookie } });
    expect(policy.json().block).toContain('169.254.0.0/16');
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/network-policy',
      headers: { cookie },
      payload: { allow: ['10.0.0.0/8'], block: [] },
    });
    expect(put.statusCode).toBe(200);
    const res = await test('127.0.0.1');
    expect(res.json().error).toMatchObject({
      code: 'NETWORK_BLOCKED',
      message: expect.stringContaining('not in the allowed network ranges'),
    });

    const bad = await app.inject({
      method: 'PUT',
      url: '/api/admin/network-policy',
      headers: { cookie },
      payload: { allow: ['nope'], block: [] },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('exports with a passphrase and imports into another account', async () => {
    const cookie = await setup();
    const group = (
      await app.inject({
        method: 'POST',
        url: '/api/connection-groups',
        headers: { cookie },
        payload: { name: 'Prod' },
      })
    ).json();
    await app.inject({
      method: 'POST',
      url: '/api/connections',
      headers: { cookie },
      payload: { ...pgInput, groupId: group.id },
    });

    const exp = await app.inject({
      method: 'POST',
      url: '/api/connections/export',
      headers: { cookie },
      payload: { includeSecrets: true, passphrase: 'correct horse' },
    });
    expect(exp.statusCode).toBe(200);
    expect(exp.body).not.toContain('super-secret-pw');
    expect(exp.body).not.toContain('Local PG');
    const file = exp.json();
    expect(file).toMatchObject({ format: 'dbstudio-connections', version: 1 });

    const other = await register(app, 'other@example.com');
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/connections/import',
      headers: { cookie: other.cookie },
      payload: { file, passphrase: 'wrong' },
    });
    expect(wrong.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/connections/import',
      headers: { cookie: other.cookie },
      payload: { file, passphrase: 'correct horse' },
    });
    expect(ok.json()).toEqual({ imported: 1 });
    const list = (
      await app.inject({ url: '/api/connections', headers: { cookie: other.cookie } })
    ).json();
    expect(list.groups.map((g: { name: string }) => g.name)).toEqual(['Prod']);
    expect(list.connections[0]).toMatchObject({
      name: 'Local PG',
      hasPassword: true,
      groupId: list.groups[0].id,
      ssh: { hasPrivateKey: true },
    });
  });

  it('lists registered drivers with capabilities', async () => {
    const cookie = await setup();
    const res = (await app.inject({ url: '/api/drivers', headers: { cookie } })).json();
    const pg = res.drivers.find((d: { engine: string }) => d.engine === 'postgres');
    expect(pg.capabilities).toMatchObject({ schemas: true, databaseScopedSessions: true });
    expect(res.drivers.map((d: { engine: string }) => d.engine)).toEqual(
      expect.arrayContaining(['mysql', 'mariadb', 'postgres']),
    );
  });
});
