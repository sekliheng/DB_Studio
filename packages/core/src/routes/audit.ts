import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq, ilike, inArray, lt } from 'drizzle-orm';
import { auditQuerySchema, hasRole, type AuditEntry } from '@dbstudio/shared';
import { connections, queryHistory, users } from '../db/schema.js';
import { requireAuth } from '../plugins/auth.js';

/** Statements run on audited connections: admins see all, others those on connections they own. */
export const auditRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.get('/audit', { schema: { querystring: auditQuerySchema } }, async (req) => {
    const q = req.query;
    const conds = [eq(queryHistory.audited, true)];
    if (!hasRole(req.user!.role, 'admin'))
      conds.push(
        inArray(
          queryHistory.connectionId,
          app.db
            .select({ id: connections.id })
            .from(connections)
            .where(eq(connections.ownerId, req.user!.id)),
        ),
      );
    if (q.connectionId) conds.push(eq(queryHistory.connectionId, q.connectionId));
    if (q.userId) conds.push(eq(queryHistory.userId, q.userId));
    if (q.status) conds.push(eq(queryHistory.status, q.status));
    if (q.search) conds.push(ilike(queryHistory.sql, `%${q.search.replace(/[%_\\]/g, '\\$&')}%`));
    if (q.before) conds.push(lt(queryHistory.createdAt, new Date(q.before)));
    const rows = await app.db
      .select({ h: queryHistory, email: users.email, displayName: users.displayName })
      .from(queryHistory)
      .innerJoin(users, eq(queryHistory.userId, users.id))
      .where(and(...conds))
      .orderBy(desc(queryHistory.createdAt))
      .limit(q.limit);
    return {
      entries: rows.map(({ h, email, displayName }): AuditEntry => ({
        id: h.id,
        user: { id: h.userId, displayName, email },
        connectionId: h.connectionId,
        connectionName: h.connectionName ?? '',
        database: h.database,
        sql: h.sql,
        status: h.status as AuditEntry['status'],
        durationMs: h.durationMs,
        rowCount: h.rowCount,
        error: h.error,
        createdAt: h.createdAt.toISOString(),
      })),
    };
  });
};
