import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { DatabaseDriver, ServerMonitor } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  killProcessSchema,
  setVariableSchema,
  type ProcessInfo,
  type ServerStatus,
  type ServerVariable,
} from '@dbstudio/shared';
import type { ConnectionRow, UserRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';
import { assertMayChange, recordHistory } from '../services/changes.js';

const idParams = z.object({ id: z.uuid() });
/** Monitor reads use their own session so a busy browsing session does not stall the charts. */
const SESSION = { sessionKey: 'monitor' };

function monitorOf(d: DatabaseDriver, need: 'processList' | 'serverVariables' | 'serverStatus') {
  if (!d.monitor || !d.capabilities[need])
    throw new HttpError(400, ERROR_CODES.NOT_SUPPORTED, `This engine does not offer ${need}`);
  return d.monitor;
}

/** Server monitor: process list (kill), server variables (change), status counters. */
export const monitorRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  /** Kill/set run statements built by the driver: same rules as every other change. */
  async function runChange(
    user: UserRow,
    conn: ConnectionRow,
    build: (m: ServerMonitor) => string[],
    opts: { execute: boolean; confirm?: boolean; alwaysConfirm: boolean; what: string },
  ): Promise<{ statements: string[]; executed: boolean }> {
    return app.pool.run(user.id, conn.id, SESSION, async (s, d) => {
      const statements = build(d.monitor!);
      if (!opts.execute) return { statements, executed: false };
      assertMayChange(user, conn, {
        confirm: opts.confirm,
        destructive: opts.alwaysConfirm,
        what: opts.what,
      });
      let error: string | null = null;
      const started = performance.now();
      try {
        for (const sql of statements)
          await (d.monitor!.run ? d.monitor!.run(s, sql) : s.query(sql));
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        await recordHistory(app, {
          userId: user.id,
          connectionId: conn.id,
          sql: statements.map((x) => `${x};`).join('\n'),
          durationMs: performance.now() - started,
          error,
        });
      }
      return { statements, executed: true };
    });
  }

  app.get(
    '/connections/:id/monitor/processes',
    { schema: { params: idParams } },
    async (req): Promise<{ processes: ProcessInfo[] }> => {
      const user = req.user!;
      await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, req.params.id, SESSION, async (s, d) => ({
        processes: await monitorOf(d, 'processList').listProcesses(s),
      }));
    },
  );

  app.post(
    '/connections/:id/monitor/kill',
    { schema: { params: idParams, body: killProcessSchema } },
    async (req) => {
      const user = req.user!;
      const conn = await app.connections.get(user.id, req.params.id);
      const { id, queryOnly, execute, confirm } = req.body;
      return runChange(user, conn, (m) => m.buildKill(id, { queryOnly }), {
        execute,
        confirm,
        alwaysConfirm: !queryOnly,
        what: 'Ending a session',
      });
    },
  );

  app.get(
    '/connections/:id/monitor/variables',
    { schema: { params: idParams } },
    async (req): Promise<{ variables: ServerVariable[] }> => {
      const user = req.user!;
      await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, req.params.id, SESSION, async (s, d) => ({
        variables: await monitorOf(d, 'serverVariables').listVariables(s),
      }));
    },
  );

  app.post(
    '/connections/:id/monitor/variables',
    { schema: { params: idParams, body: setVariableSchema } },
    async (req) => {
      const user = req.user!;
      const conn = await app.connections.get(user.id, req.params.id);
      const { name, value, execute, confirm } = req.body;
      return runChange(user, conn, (m) => m.buildSetVariable(name, value), {
        execute,
        confirm,
        // A server-wide setting affects every user of the server.
        alwaysConfirm: true,
        what: 'Changing a server variable',
      });
    },
  );

  app.get(
    '/connections/:id/monitor/status',
    { schema: { params: idParams } },
    async (req): Promise<ServerStatus> => {
      const user = req.user!;
      await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, req.params.id, SESSION, async (s, d) =>
        monitorOf(d, 'serverStatus').getStatus(s),
      );
    },
  );
};
