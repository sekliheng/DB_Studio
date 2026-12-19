import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ProcessInfo, ServerStatus, ServerVariable } from '@dbstudio/shared';
import { portOpen, register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up`; SQL Server and Oracle run when their containers are up.
let app: FastifyInstance;
let cookie: string;
let userId: string;

async function api(method: 'GET' | 'POST', url: string, payload?: unknown) {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: { cookie },
    payload: payload as Record<string, unknown> | undefined,
  });
}

beforeAll(async () => {
  app = await testApp();
  const reg = await register(app, 'monitor@example.com');
  cookie = reg.cookie;
  userId = reg.body.user.id;
});
afterAll(() => app.close());

interface Engine {
  name: string;
  up: boolean;
  conn: object;
  /** Returns the session id of the session that runs it. */
  selfId: string;
  /** A variable to preview a change of, and the statement expected. */
  setPreview: [string, string, RegExp];
}

const mssqlUp = await portOpen(11433);
const oracleUp = await portOpen(11521);
const server = { host: '127.0.0.1', username: 'dbstudio', password: 'dbstudio_pw' };
const ENGINES: Engine[] = [
  {
    name: 'postgres',
    up: true,
    conn: { engine: 'postgres', port: 15432, database: 'dbstudio', ...server },
    selfId: 'SELECT pg_backend_pid()',
    setPreview: ['work_mem', '8MB', /^ALTER SYSTEM SET work_mem = '8MB'$/],
  },
  {
    name: 'mysql',
    up: true,
    conn: { engine: 'mysql', port: 13306, database: 'shop', ...server },
    selfId: 'SELECT CONNECTION_ID()',
    setPreview: ['max_connections', '300', /^SET GLOBAL max_connections = 300$/],
  },
  {
    name: 'mssql',
    up: mssqlUp,
    conn: { engine: 'mssql', port: 11433, database: 'shop', ...server, password: 'Dbstudio_pw1!' },
    selfId: 'SELECT @@SPID',
    setPreview: ['cost threshold for parallelism', '10', /^EXEC sp_configure 'cost threshold/],
  },
  {
    name: 'oracle',
    up: oracleUp,
    conn: {
      engine: 'oracle',
      port: 11521,
      database: 'FREEPDB1',
      host: '127.0.0.1',
      username: 'shop',
      password: 'shop_pw',
    },
    selfId: `SELECT SYS_CONTEXT('USERENV','SID') || ',' || s.SERIAL# FROM V$SESSION s WHERE s.SID = SYS_CONTEXT('USERENV','SID')`,
    setPreview: ['open_cursors', '400', /^ALTER SYSTEM SET open_cursors = 400 SCOPE = BOTH$/],
  },
];

describe.each(ENGINES)('server monitor: $name', (e) => {
  it.skipIf(!e.up)(
    'lists processes, kills one, reads variables and status',
    { timeout: 60_000 },
    async () => {
      const id = (await api('POST', '/connections', { name: e.name, ...e.conn })).json()
        .id as string;
      const victimKey = 'victim';
      const victim = String(
        (await app.pool.run(userId, id, { sessionKey: victimKey }, (s) => s.query(e.selfId)))
          .rows[0]![0],
      );

      const procs = await api('GET', `/connections/${id}/monitor/processes`);
      expect(procs.statusCode, procs.body).toBe(200);
      const list = procs.json().processes as ProcessInfo[];
      expect(list.some((p) => p.self)).toBe(true);
      expect(list.map((p) => p.id)).toContain(victim);

      // Preview, then refusal without confirmation, then the kill.
      const preview = await api('POST', `/connections/${id}/monitor/kill`, { id: victim });
      expect(preview.json()).toMatchObject({ executed: false });
      expect((preview.json().statements as string[])[0]).toContain(victim.split(',')[0]!);
      const unconfirmed = await api('POST', `/connections/${id}/monitor/kill`, {
        id: victim,
        execute: true,
      });
      expect(unconfirmed.statusCode).toBe(409);
      const bad = await api('POST', `/connections/${id}/monitor/kill`, { id: '1; DROP TABLE x' });
      expect(bad.statusCode).toBeGreaterThanOrEqual(400);
      const killed = await api('POST', `/connections/${id}/monitor/kill`, {
        id: victim,
        execute: true,
        confirm: true,
      });
      expect(killed.statusCode, killed.body).toBe(200);
      let gone = false;
      for (let i = 0; i < 40 && !gone; i++) {
        const now = (await api('GET', `/connections/${id}/monitor/processes`)).json()
          .processes as ProcessInfo[];
        gone = !now.some((p) => p.id === victim);
        if (!gone) await new Promise((r) => setTimeout(r, 250));
      }
      expect(gone).toBe(true);
      await app.pool.closeSession(userId, id, victimKey).catch(() => undefined);

      const vars = await api('GET', `/connections/${id}/monitor/variables`);
      expect(vars.statusCode, vars.body).toBe(200);
      const variables = vars.json().variables as ServerVariable[];
      const [name, value, expected] = e.setPreview;
      expect(variables.find((v) => v.name === name)).toBeTruthy();
      const set = await api('POST', `/connections/${id}/monitor/variables`, { name, value });
      expect((set.json().statements as string[])[0]).toMatch(expected);
      const setUnconfirmed = await api('POST', `/connections/${id}/monitor/variables`, {
        name,
        value,
        execute: true,
      });
      expect(setUnconfirmed.statusCode).toBe(409);

      const a = (await api('GET', `/connections/${id}/monitor/status`)).json() as ServerStatus;
      expect(a.connections).toBeGreaterThan(0);
      expect(a.queries).toBeGreaterThan(0);
      expect(a.counters.length).toBeGreaterThan(0);
    },
  );
});
