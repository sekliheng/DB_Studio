import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { queryHistory } from '../db/schema.js';
import { recordHistory } from '../services/changes.js';
import { register, testApp } from '../test/helpers.js';

let app: FastifyInstance;
let owner: string;
let ann: string;
let bob: string;
let annId: string;

const pg = {
  name: 'Team DB',
  engine: 'postgres',
  host: 'db.example.com',
  port: 5432,
  username: 'app',
  password: 'top-secret',
};

async function call(cookie: string, method: string, url: string, payload?: object) {
  const res = await app.inject({
    method: method as 'GET',
    url: `/api${url}`,
    headers: { cookie },
    payload,
  });
  return { status: res.statusCode, body: res.body ? res.json() : undefined, raw: res.body };
}
const newConnection = async (extra: object = {}): Promise<string> =>
  (await call(owner, 'POST', '/connections', { ...pg, ...extra })).body.id;
const listed = async (cookie: string) =>
  (await call(cookie, 'GET', '/connections')).body.connections as {
    id: string;
    access: string;
    readOnly: boolean;
    ownerName: string | null;
  }[];

beforeEach(async () => {
  app = await testApp({ ALLOW_REGISTRATION: 'true' });
  const o = await register(app, 'owner@example.com');
  owner = o.cookie;
  const a = await register(app, 'ann@example.com');
  ann = a.cookie;
  annId = a.body.user.id;
  bob = (await register(app, 'bob@example.com')).cookie;
});
afterEach(async () => app?.close());

describe('connection sharing', () => {
  it('gives exactly the shared level, and nothing after it is revoked', async () => {
    const id = await newConnection();
    expect((await call(ann, 'GET', `/connections/${id}`)).status).toBe(404);

    const share = await call(owner, 'POST', `/connections/${id}/shares`, {
      email: 'Ann@Example.com',
      level: 'view',
    });
    expect(share.body.shares).toMatchObject([
      { level: 'view', user: { email: 'ann@example.com' } },
    ]);
    expect(await listed(ann)).toMatchObject([
      { id, access: 'view', readOnly: true, ownerName: 'owner' },
    ]);
    expect(await listed(bob)).toEqual([]);

    // Use: not read-only, but not editable either.
    await call(owner, 'POST', `/connections/${id}/shares`, {
      email: 'ann@example.com',
      level: 'use',
    });
    expect(await listed(ann)).toMatchObject([{ access: 'use', readOnly: false }]);
    expect((await call(ann, 'PUT', `/connections/${id}`, pg)).status).toBe(403);
    expect((await call(ann, 'POST', '/connections/test', { ...pg, id })).status).toBe(403);
    expect((await call(ann, 'DELETE', `/connections/${id}`)).status).toBe(403);
    expect((await call(ann, 'GET', `/connections/${id}/shares`)).status).toBe(403);
    expect(
      (
        await call(ann, 'POST', `/connections/${id}/shares`, {
          email: 'bob@example.com',
          level: 'view',
        })
      ).status,
    ).toBe(403);

    const revoked = await call(
      owner,
      'DELETE',
      `/connections/${id}/shares/${share.body.shares[0].id}`,
    );
    expect(revoked.body.shares).toEqual([]);
    expect(await listed(ann)).toEqual([]);
    expect((await call(ann, 'GET', `/connections/${id}`)).status).toBe(404);
  });

  it('never sends stored secrets to another server for someone it is shared with', async () => {
    const id = await newConnection({ auditEnabled: true });
    await call(owner, 'POST', `/connections/${id}/shares`, {
      email: 'ann@example.com',
      level: 'edit',
    });
    const { password: _, ...kept } = pg;
    // Same server: allowed, the password stays.
    const renamed = await call(ann, 'PUT', `/connections/${id}`, {
      ...kept,
      name: 'Renamed',
      auditEnabled: false,
    });
    expect(renamed.body).toMatchObject({ name: 'Renamed', hasPassword: true, auditEnabled: true });
    expect(renamed.raw).not.toContain('top-secret');

    // Another host, user, SSH tunnel or weaker TLS, with the password left out: refused.
    for (const change of [
      { host: 'evil.example.com' },
      { port: 6000 },
      { username: 'other' },
      { ssl: { mode: 'require' } },
      { ssh: { enabled: true, host: 'evil', username: 'x', password: 'y' } },
      { advanced: { engineOptions: { server: 'evil' } } },
    ]) {
      const body = { ...kept, ...change };
      expect((await call(ann, 'PUT', `/connections/${id}`, body)).status).toBe(400);
      expect((await call(ann, 'POST', '/connections/test', { ...body, id })).status).toBe(400);
    }
    const moved = await call(ann, 'PUT', `/connections/${id}`, {
      ...kept,
      host: 'new.example.com',
      password: 'mine',
    });
    expect(moved.status).toBe(200);
    // The owner may move their own connection without typing the password again.
    expect((await call(owner, 'PUT', `/connections/${id}`, kept)).status).toBe(200);
  });

  it('copies no secrets when duplicating, and exports only own connections', async () => {
    const id = await newConnection();
    await call(owner, 'POST', `/connections/${id}/shares`, {
      email: 'ann@example.com',
      level: 'use',
    });
    const copy = await call(ann, 'POST', `/connections/${id}/duplicate`);
    expect(copy.body).toMatchObject({ access: 'owner', hasPassword: false });
    expect((await listed(owner)).length).toBe(1);

    const file = await call(ann, 'POST', '/connections/export', {
      ids: [id],
      includeSecrets: true,
      passphrase: 'long enough',
    });
    const back = await call(bob, 'POST', '/connections/import', {
      file: file.body,
      passphrase: 'long enough',
    });
    expect(back.body.imported).toBe(0);
  });
});

describe('projects', () => {
  const project = async () =>
    (await call(owner, 'POST', '/projects', { name: 'Reports' })).body.project.id as string;

  it('shares items by role and returns them when someone leaves', async () => {
    const pid = await project();
    expect((await call(ann, 'GET', `/projects/${pid}`)).status).toBe(404);
    const q = (await call(owner, 'POST', '/saved-queries', { name: 'Totals', sql: 'SELECT 1' }))
      .body.query.id;
    await call(owner, 'PUT', `/shared-items/query/${q}`, { projectId: pid });
    expect((await call(ann, 'GET', '/saved-queries')).body.queries).toEqual([]);

    await call(owner, 'POST', `/projects/${pid}/members`, {
      email: 'ann@example.com',
      role: 'viewer',
    });
    expect((await call(ann, 'GET', '/saved-queries')).body.queries).toMatchObject([
      { id: q, mine: false, canEdit: false, projectId: pid },
    ]);
    expect((await call(ann, 'PUT', `/saved-queries/${q}`, { sql: 'SELECT 2' })).status).toBe(403);
    // A viewer cannot add items, and nobody can share what is not theirs.
    const mine = (await call(ann, 'POST', '/saved-queries', { name: 'A', sql: 'SELECT 3' })).body
      .query.id;
    expect((await call(ann, 'PUT', `/shared-items/query/${mine}`, { projectId: pid })).status).toBe(
      403,
    );
    expect((await call(ann, 'PUT', `/shared-items/query/${q}`, { projectId: null })).status).toBe(
      404,
    );

    await call(owner, 'POST', `/projects/${pid}/members`, {
      email: 'ann@example.com',
      role: 'editor',
    });
    expect((await call(ann, 'PUT', `/saved-queries/${q}`, { sql: 'SELECT 2' })).status).toBe(200);
    expect((await call(ann, 'DELETE', `/saved-queries/${q}`)).status).toBe(404);
    await call(ann, 'PUT', `/shared-items/query/${mine}`, { projectId: pid });
    expect((await call(owner, 'GET', '/saved-queries')).body.queries).toHaveLength(2);

    // Leaving takes one's own items along and ends access to the rest.
    expect((await call(ann, 'DELETE', `/projects/${pid}/members/${annId}`)).status).toBe(204);
    expect((await call(owner, 'GET', '/saved-queries')).body.queries).toHaveLength(1);
    expect((await call(ann, 'GET', '/saved-queries')).body.queries).toMatchObject([{ id: mine }]);

    expect((await call(owner, 'DELETE', `/projects/${pid}`)).status).toBe(204);
    expect((await call(owner, 'GET', '/saved-queries')).body.queries).toMatchObject([
      { id: q, projectId: null },
    ]);
  });

  it('shares connections with members, at the highest level they have', async () => {
    const pid = await project();
    const id = await newConnection();
    await call(owner, 'POST', `/projects/${pid}/members`, {
      email: 'ann@example.com',
      role: 'viewer',
    });
    await call(owner, 'POST', `/connections/${id}/shares`, { projectId: pid, level: 'view' });
    expect(await listed(ann)).toMatchObject([{ id, access: 'view' }]);
    await call(owner, 'POST', `/connections/${id}/shares`, {
      email: 'ann@example.com',
      level: 'use',
    });
    expect(await listed(ann)).toMatchObject([{ id, access: 'use', readOnly: false }]);
    expect(await listed(bob)).toEqual([]);
    expect((await call(ann, 'GET', `/projects/${pid}`)).body.project.connections).toMatchObject([
      { id, level: 'view' },
    ]);
    // A member who is not the owner manages nobody.
    expect(
      (
        await call(ann, 'POST', `/projects/${pid}/members`, {
          email: 'bob@example.com',
          role: 'editor',
        })
      ).status,
    ).toBe(403);
  });

  it('shares the charts of a dashboard with it; profiles are edited by their owner only', async () => {
    const pid = await project();
    const conn = await newConnection();
    await call(owner, 'POST', `/projects/${pid}/members`, {
      email: 'ann@example.com',
      role: 'editor',
    });
    const chart = (
      await call(owner, 'POST', '/charts', {
        name: 'C',
        connectionId: conn,
        sql: 'SELECT 1',
        type: 'bar',
        config: {},
      })
    ).body.chart;
    const dash = (
      await call(owner, 'POST', '/dashboards', {
        name: 'D',
        items: [{ id: 'a', chartId: chart.id, x: 0, y: 0, w: 4, h: 4 }],
      })
    ).body.dashboard;
    await call(owner, 'PUT', `/shared-items/dashboard/${dash.id}`, { projectId: pid });
    expect((await call(ann, 'GET', '/charts')).body.charts).toMatchObject([{ id: chart.id }]);
    // Seeing a chart does not open its database.
    expect(
      (await call(ann, 'POST', '/charts/data', { connectionId: conn, sql: 'SELECT 1' })).status,
    ).toBe(404);
  });
});

describe('invitations', () => {
  it('creates one account with the invited address and role', async () => {
    const created = await call(owner, 'POST', '/invitations', {
      email: 'new@example.com',
      role: 'viewer',
    });
    const { token } = created.body;
    expect(
      (await call(ann, 'POST', '/invitations', { email: 'x@y.io', role: 'admin' })).status,
    ).toBe(403);
    expect((await call(owner, 'GET', '/invitations')).raw).not.toContain(token);
    expect((await call('', 'POST', '/auth/invitation', { token })).body).toEqual({
      email: 'new@example.com',
      role: 'viewer',
    });
    const accept = { token, displayName: 'New', password: 'long enough pw' };
    const both = await Promise.all([
      call('', 'POST', '/auth/accept-invitation', accept),
      call('', 'POST', '/auth/accept-invitation', accept),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 404]);
    expect(both.find((r) => r.status === 201)!.body.user).toMatchObject({
      email: 'new@example.com',
      role: 'viewer',
    });
    expect(
      (await call(owner, 'POST', '/invitations', { email: 'new@example.com', role: 'viewer' }))
        .status,
    ).toBe(409);
  });

  it('replaces the link when inviting again, and revokes', async () => {
    const first = await call(owner, 'POST', '/invitations', {
      email: 'n@example.com',
      role: 'viewer',
    });
    const second = await call(owner, 'POST', '/invitations', {
      email: 'n@example.com',
      role: 'developer',
    });
    expect((await call('', 'POST', '/auth/invitation', { token: first.body.token })).status).toBe(
      404,
    );
    await call(owner, 'DELETE', `/invitations/${second.body.invitation.id}`);
    expect((await call('', 'POST', '/auth/invitation', { token: second.body.token })).status).toBe(
      404,
    );
  });
});

describe('audit log', () => {
  it('keeps audited statements after the user clears their history', async () => {
    const audited = await newConnection({ auditEnabled: true });
    const plain = await newConnection({ name: 'Plain' });
    for (const connectionId of [audited, plain])
      await recordHistory(app, { userId: annId, connectionId, sql: 'SELECT 42', durationMs: 1 });
    await recordHistory(app, {
      userId: annId,
      connectionId: plain,
      sql: 'job',
      durationMs: 1,
      auditOnly: true,
    });
    expect((await call(ann, 'GET', '/history')).body.entries).toHaveLength(2);
    await call(ann, 'DELETE', '/history');
    expect((await call(ann, 'GET', '/history')).body.entries).toEqual([]);
    expect(await app.db.select().from(queryHistory)).toHaveLength(1);

    // The owner (also an admin here) sees it; the person who ran it does not see the log.
    expect((await call(owner, 'GET', '/audit')).body.entries).toMatchObject([
      { sql: 'SELECT 42', connectionName: 'Team DB', user: { email: 'ann@example.com' } },
    ]);
    expect((await call(ann, 'GET', '/audit')).body.entries).toEqual([]);
    // Deleting the connection does not delete the log.
    await call(owner, 'DELETE', `/connections/${audited}`);
    expect((await call(owner, 'GET', '/audit')).body.entries).toMatchObject([
      { connectionName: 'Team DB', connectionId: null },
    ]);
  });
});

describe('workspace', () => {
  it('stores the tabs per user', async () => {
    const state = {
      tabs: [{ id: 'q', kind: 'query', title: 'Q', state: { sql: 'x' } }],
      activeId: 'q',
    };
    expect((await call(ann, 'GET', '/workspace')).body).toEqual({ state: null, updatedAt: null });
    const put = await call(ann, 'PUT', '/workspace', state);
    expect((await call(ann, 'GET', '/workspace')).body).toEqual({
      state,
      updatedAt: put.body.updatedAt,
    });
    expect((await call(bob, 'GET', '/workspace')).body.state).toBeNull();
  });
});
