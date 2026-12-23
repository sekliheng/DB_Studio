import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { checkWhereFragment, type Dialect } from '@dbstudio/sql-tools';
import type { DatabaseDriver, DriverSession, TableTarget } from '@dbstudio/drivers';
import {
  applyChangesSchema,
  dataCountRequestSchema,
  dataPageRequestSchema,
  ERROR_CODES,
  hasRole,
  type ApplyChangesResult,
  type DataPage,
} from '@dbstudio/shared';
import { recordHistory } from '../services/changes.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const COUNT_TIMEOUT_MS = 60_000;

/** Table data viewer: paged reads, row counts, and applying grid edits in one transaction. */
export const dataRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  const checkWhere = (engine: string, where?: string) => {
    if (!where?.trim()) return;
    const problem = checkWhereFragment(where, engine as Dialect);
    if (problem) throw new HttpError(400, ERROR_CODES.VALIDATION, problem);
  };

  const onSession = <T>(
    userId: string,
    connectionId: string,
    target: { table: TableTarget; sessionKey?: string },
    fn: (s: DriverSession, d: DatabaseDriver) => Promise<T>,
  ) =>
    app.pool.run(
      userId,
      connectionId,
      { sessionKey: target.sessionKey ?? 'data', database: target.table.database },
      fn,
    );

  app.post(
    '/connections/:id/data/page',
    { schema: { params: idParams, body: dataPageRequestSchema } },
    async (req): Promise<DataPage> => {
      const conn = await app.connections.get(req.user!.id, req.params.id);
      checkWhere(conn.engine, req.body.where);
      return onSession(req.user!.id, req.params.id, req.body, async (s, d) => {
        const q = req.body;
        const sql = d.buildSelectPage({ ...q, limit: q.limit, offset: q.offset });
        const r = await s.query(sql, [], { maxRows: q.limit + 1 });
        await recordHistory(app, {
          userId: req.user!.id,
          connectionId: conn.id,
          database: q.table.database ?? q.table.schema,
          sql,
          durationMs: r.durationMs,
          rowCount: Math.min(r.rows.length, q.limit),
          auditOnly: true,
        });
        return {
          columns: r.columns,
          rows: r.rows.slice(0, q.limit),
          hasMore: r.rows.length > q.limit,
          durationMs: r.durationMs,
          sql,
        };
      });
    },
  );

  app.post(
    '/connections/:id/data/count',
    { schema: { params: idParams, body: dataCountRequestSchema } },
    async (req) => {
      const conn = await app.connections.get(req.user!.id, req.params.id);
      checkWhere(conn.engine, req.body.where);
      return onSession(req.user!.id, req.params.id, req.body, async (s, d) => {
        const r = await s.query(d.buildCount(req.body), [], {
          maxRows: 1,
          timeoutMs: COUNT_TIMEOUT_MS,
        });
        return { count: Number(r.rows[0]?.[0] ?? 0) };
      });
    },
  );

  app.post(
    '/connections/:id/data/changes',
    { schema: { params: idParams, body: applyChangesSchema } },
    async (req): Promise<ApplyChangesResult> => {
      const user = req.user!;
      const body = req.body;
      const conn = await app.connections.get(user.id, req.params.id);
      return onSession(user.id, req.params.id, body, async (s, d) => {
        const structure = await d.getTableStructure(s, body.table);
        const statements = d.buildRowChanges(body.table, body.changes, structure.columns);
        if (body.preview) return { statements };

        if (!hasRole(user.role, 'developer'))
          throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Viewers cannot change data');
        if (conn.readOnly)
          throw new HttpError(403, ERROR_CODES.READ_ONLY, 'This connection is read-only.');
        const deletes = body.changes.some((c) => c.kind === 'delete');
        if ((deletes || conn.isProduction) && !body.confirmed)
          throw new HttpError(
            409,
            ERROR_CODES.CONFIRMATION_REQUIRED,
            conn.isProduction
              ? 'Changes on a production connection must be confirmed.'
              : 'Deleting rows must be confirmed.',
          );
        if (s.inTransaction)
          throw new HttpError(409, ERROR_CODES.CONFLICT, 'A transaction is already open.');

        const started = performance.now();
        const affected: number[] = [];
        await s.beginTransaction();
        try {
          let i = 0;
          for (const ch of body.changes) {
            // An empty update builds no statement; keep changes and statements aligned.
            if (ch.kind === 'update' && !Object.keys(ch.values).length) continue;
            const sql = statements[i++]!;
            const r = await s.query(sql);
            const n = r.affectedRows ?? 0;
            affected.push(n);
            if (ch.kind !== 'insert' && n !== 1)
              throw new HttpError(
                409,
                ERROR_CODES.ROW_CONFLICT,
                n === 0
                  ? 'The row was changed or deleted by someone else. Reload and try again.'
                  : `The row key matched ${n} rows; nothing was changed.`,
                { statement: sql },
              );
          }
          await s.commit();
        } catch (err) {
          await s.rollback().catch(() => undefined);
          throw err;
        }
        const durationMs = performance.now() - started;
        await recordHistory(app, {
          userId: user.id,
          connectionId: conn.id,
          database: body.table.database ?? body.table.schema,
          sql: statements.map((x) => `${x};`).join('\n'),
          durationMs,
          rowCount: affected.reduce((a, b) => a + b, 0),
        });
        return { statements, affected, durationMs };
      });
    },
  );
};
