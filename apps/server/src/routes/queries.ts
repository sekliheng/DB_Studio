import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq, ilike, lt } from 'drizzle-orm';
import { z } from 'zod';
import { classifyStatement, isWrite, type Dialect } from '@dbstudio/sql-tools';
import {
  BUILTIN_SNIPPETS,
  ERROR_CODES,
  explainRequestSchema,
  historyQuerySchema,
  savedQueryInputSchema,
  snippetInputSchema,
} from '@dbstudio/shared';
import { queryHistory, savedQueries, snippets } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth, requireRole } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const iso = (d: Date) => d.toISOString();

/** History, saved queries, snippets, explain and autocomplete metadata for the SQL editor. */
export const queryRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  /* ---------- history ---------- */
  app.get('/history', { schema: { querystring: historyQuerySchema } }, async (req) => {
    const q = req.query;
    const conds = [eq(queryHistory.userId, req.user!.id)];
    if (q.connectionId) conds.push(eq(queryHistory.connectionId, q.connectionId));
    if (q.search) conds.push(ilike(queryHistory.sql, `%${q.search.replace(/[%_\\]/g, '\\$&')}%`));
    if (q.before) conds.push(lt(queryHistory.createdAt, new Date(q.before)));
    const rows = await app.db
      .select()
      .from(queryHistory)
      .where(and(...conds))
      .orderBy(desc(queryHistory.createdAt))
      .limit(q.limit);
    return {
      entries: rows.map((r) => ({
        id: r.id,
        connectionId: r.connectionId,
        database: r.database,
        sql: r.sql,
        status: r.status as 'ok' | 'error' | 'cancelled',
        durationMs: r.durationMs,
        rowCount: r.rowCount,
        error: r.error,
        createdAt: iso(r.createdAt),
      })),
    };
  });

  app.delete('/history', async (req, reply) => {
    await app.db.delete(queryHistory).where(eq(queryHistory.userId, req.user!.id));
    return reply.status(204).send();
  });

  /* ---------- saved queries ---------- */
  const toSaved = (r: typeof savedQueries.$inferSelect) => ({
    id: r.id,
    name: r.name,
    folder: r.folder,
    sql: r.sql,
    connectionId: r.connectionId,
    database: r.database,
    schema: r.schema,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  });
  const ownSaved = async (userId: string, id: string) => {
    const [row] = await app.db
      .select()
      .from(savedQueries)
      .where(and(eq(savedQueries.id, id), eq(savedQueries.ownerId, userId)));
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Saved query not found');
    return row;
  };
  const checkConnection = async (userId: string, connectionId: string | null | undefined) => {
    if (connectionId) await app.connections.get(userId, connectionId);
  };

  app.get(
    '/saved-queries',
    { schema: { querystring: z.object({ connectionId: z.uuid().optional() }) } },
    async (req) => {
      const conds = [eq(savedQueries.ownerId, req.user!.id)];
      if (req.query.connectionId) conds.push(eq(savedQueries.connectionId, req.query.connectionId));
      const rows = await app.db
        .select()
        .from(savedQueries)
        .where(and(...conds))
        .orderBy(savedQueries.folder, savedQueries.name);
      return { queries: rows.map(toSaved) };
    },
  );

  app.get('/saved-queries/:id', { schema: { params: idParams } }, async (req) => ({
    query: toSaved(await ownSaved(req.user!.id, req.params.id)),
  }));

  app.post(
    '/saved-queries',
    { preHandler: requireRole('viewer'), schema: { body: savedQueryInputSchema } },
    async (req, reply) => {
      await checkConnection(req.user!.id, req.body.connectionId);
      const [row] = await app.db
        .insert(savedQueries)
        .values({ ...req.body, ownerId: req.user!.id })
        .returning();
      return reply.status(201).send({ query: toSaved(row!) });
    },
  );

  app.put(
    '/saved-queries/:id',
    { schema: { params: idParams, body: savedQueryInputSchema.partial() } },
    async (req) => {
      await ownSaved(req.user!.id, req.params.id);
      await checkConnection(req.user!.id, req.body.connectionId);
      const [row] = await app.db
        .update(savedQueries)
        .set({ ...req.body, updatedAt: new Date() })
        .where(eq(savedQueries.id, req.params.id))
        .returning();
      return { query: toSaved(row!) };
    },
  );

  app.delete('/saved-queries/:id', { schema: { params: idParams } }, async (req, reply) => {
    await ownSaved(req.user!.id, req.params.id);
    await app.db.delete(savedQueries).where(eq(savedQueries.id, req.params.id));
    return reply.status(204).send();
  });

  /* ---------- snippets ---------- */
  app.get('/snippets', async (req) => {
    const rows = await app.db
      .select()
      .from(snippets)
      .where(eq(snippets.ownerId, req.user!.id))
      .orderBy(snippets.name);
    return {
      snippets: [
        ...BUILTIN_SNIPPETS,
        ...rows.map((r) => ({
          id: r.id,
          name: r.name,
          prefix: r.prefix,
          body: r.body,
          description: r.description,
          builtIn: false,
        })),
      ],
    };
  });

  app.post('/snippets', { schema: { body: snippetInputSchema } }, async (req, reply) => {
    const [row] = await app.db
      .insert(snippets)
      .values({ ...req.body, ownerId: req.user!.id })
      .returning();
    return reply.status(201).send({ snippet: { ...req.body, id: row!.id, builtIn: false } });
  });

  app.put(
    '/snippets/:id',
    { schema: { params: idParams, body: snippetInputSchema } },
    async (req) => {
      const [row] = await app.db
        .update(snippets)
        .set(req.body)
        .where(and(eq(snippets.id, req.params.id), eq(snippets.ownerId, req.user!.id)))
        .returning();
      if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Snippet not found');
      return { snippet: { ...req.body, id: row.id, builtIn: false } };
    },
  );

  app.delete('/snippets/:id', { schema: { params: idParams } }, async (req, reply) => {
    await app.db
      .delete(snippets)
      .where(and(eq(snippets.id, req.params.id), eq(snippets.ownerId, req.user!.id)));
    return reply.status(204).send();
  });

  /* ---------- explain & autocomplete ---------- */
  app.post(
    '/connections/:id/explain',
    { schema: { params: idParams, body: explainRequestSchema } },
    async (req) => {
      const conn = await app.connections.get(req.user!.id, req.params.id);
      const write = isWrite(classifyStatement(req.body.sql, conn.engine as Dialect));
      if (req.body.analyze && write) {
        // EXPLAIN ANALYZE runs the statement (inside a transaction we roll back).
        if (conn.readOnly)
          throw new HttpError(403, ERROR_CODES.READ_ONLY, 'This connection is read-only.');
        if (conn.isProduction && !req.body.confirmed)
          throw new HttpError(
            409,
            ERROR_CODES.CONFIRMATION_REQUIRED,
            'EXPLAIN ANALYZE executes the statement on a production connection.',
          );
      }
      return app.pool.run(
        req.user!.id,
        req.params.id,
        { sessionKey: req.body.sessionKey, database: req.body.database },
        async (s) => {
          if (req.body.database || req.body.schema)
            await s.setContext({ database: req.body.database, schema: req.body.schema });
          return { plan: await s.explain(req.body.sql, { analyze: req.body.analyze }) };
        },
      );
    },
  );

  app.get(
    '/connections/:id/meta/columns',
    {
      schema: {
        params: idParams,
        querystring: z.object({
          database: z.string().max(256).optional(),
          schema: z.string().max(256).optional(),
        }),
      },
    },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, { database: req.query.database }, async (s, d) => ({
        tables: await d.listColumns(s, { database: req.query.database, schema: req.query.schema }),
      })),
  );
};
