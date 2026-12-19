import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { DatabaseDriver, MongoOps, RedisOps } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  mongoAggregateSchema,
  mongoAnalyzeSchema,
  mongoChangeSchema,
  mongoFindSchema,
  mongoRefSchema,
  nosqlChangeOptions,
  redisChangeSchema,
  redisCommandSchema,
  redisGetSchema,
  redisScanSchema,
  type NosqlChangeResult,
} from '@dbstudio/shared';
import type { ConnectionRow, UserRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';
import { assertMayChange, recordHistory } from '../services/changes.js';

const idParams = z.object({ id: z.uuid() });

export function mongoOf(d: DatabaseDriver): MongoOps {
  if (!d.mongo)
    throw new HttpError(400, ERROR_CODES.NOT_SUPPORTED, 'This is not a document database');
  return d.mongo;
}
function redisOf(d: DatabaseDriver): RedisOps {
  if (!d.redis)
    throw new HttpError(400, ERROR_CODES.NOT_SUPPORTED, 'This is not a key-value database');
  return d.redis;
}

const MONGO_DESTRUCTIVE = new Set(['delete', 'dropIndex', 'dropCollection']);

/** MongoDB documents and Redis keys: reads, changes (with a preview) and the Redis console. */
export const nosqlRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  /** Run and record one statement in the history. */
  async function recorded<T>(
    h: { user: UserRow; conn: ConnectionRow; database: string; text: string },
    fn: () => Promise<T>,
    count: (r: T) => number | undefined,
    errorOf: (r: T) => string | undefined = () => undefined,
  ): Promise<T> {
    const started = performance.now();
    const base = {
      userId: h.user.id,
      connectionId: h.conn.id,
      database: h.database,
      sql: h.text,
    };
    try {
      const r = await fn();
      await recordHistory(app, {
        ...base,
        durationMs: performance.now() - started,
        rowCount: count(r),
        error: errorOf(r),
      });
      return r;
    } catch (err) {
      await recordHistory(app, {
        ...base,
        durationMs: performance.now() - started,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  /* ---------------- MongoDB ---------------- */

  app.post(
    '/connections/:id/mongo/find',
    { schema: { params: idParams, body: mongoFindSchema } },
    async (req) => {
      const user = req.user!;
      const conn = await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, conn.id, {}, async (s, d) => {
        const ops = mongoOf(d);
        return recorded(
          { user, conn, database: req.body.database, text: ops.queryText(req.body) },
          () => ops.find(s, req.body),
          (r) => r.docs.length,
        );
      });
    },
  );

  app.post(
    '/connections/:id/mongo/count',
    { schema: { params: idParams, body: mongoFindSchema } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, {}, async (s, d) => ({
        count: await mongoOf(d).count(s, req.body),
      })),
  );

  app.post(
    '/connections/:id/mongo/aggregate',
    { schema: { params: idParams, body: mongoAggregateSchema } },
    async (req) => {
      const user = req.user!;
      const conn = await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, conn.id, {}, async (s, d) => {
        const ops = mongoOf(d);
        if (ops.pipelineWrites(req.body.pipeline))
          assertMayChange(user, conn, {
            confirm: req.body.confirm,
            destructive: true,
            what: 'A pipeline that writes ($out, $merge)',
          });
        return recorded(
          { user, conn, database: req.body.database, text: ops.queryText(req.body) },
          () => ops.aggregate(s, req.body),
          (r) => r.docs.length,
        );
      });
    },
  );

  app.post(
    '/connections/:id/mongo/indexes',
    { schema: { params: idParams, body: mongoRefSchema } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, {}, async (s, d) => ({
        indexes: await mongoOf(d).listIndexes(s, req.body),
      })),
  );

  app.post(
    '/connections/:id/mongo/analyze',
    { schema: { params: idParams, body: mongoAnalyzeSchema } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, {}, (s, d) =>
        mongoOf(d).analyze(s, req.body, req.body.sample),
      ),
  );

  app.post(
    '/connections/:id/mongo/change',
    {
      schema: {
        params: idParams,
        body: z.object({ change: mongoChangeSchema, ...nosqlChangeOptions }),
      },
    },
    async (req): Promise<NosqlChangeResult> => {
      const user = req.user!;
      const { change, execute, confirm } = req.body;
      const conn = await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, conn.id, {}, async (s, d) => {
        const ops = mongoOf(d);
        const statements = ops.buildChange(change);
        const destructive = MONGO_DESTRUCTIVE.has(change.kind);
        if (!execute) return { statements, destructive, executed: false };
        assertMayChange(user, conn, { confirm, destructive, what: 'Deleting data' });
        const affected = await recorded(
          { user, conn, database: change.database, text: statements.join('\n') },
          () => ops.applyChange(s, change),
          (n) => n,
        );
        return { statements, destructive, executed: true, affected };
      });
    },
  );

  /* ---------------- Redis ---------------- */

  app.post(
    '/connections/:id/redis/scan',
    { schema: { params: idParams, body: redisScanSchema } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, { database: req.body.database }, (s, d) =>
        redisOf(d).scan(s, req.body),
      ),
  );

  app.post(
    '/connections/:id/redis/get',
    { schema: { params: idParams, body: redisGetSchema } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, { database: req.body.database }, (s, d) =>
        redisOf(d).get(s, req.body),
      ),
  );

  app.post(
    '/connections/:id/redis/change',
    {
      schema: {
        params: idParams,
        body: z.object({
          database: redisGetSchema.shape.database,
          change: redisChangeSchema,
          ...nosqlChangeOptions,
        }),
      },
    },
    async (req): Promise<NosqlChangeResult> => {
      const user = req.user!;
      const { database, change, execute, confirm } = req.body;
      const conn = await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, conn.id, { database }, async (s, d) => {
        const ops = redisOf(d);
        const statements = ops.buildChange(change);
        const destructive = change.kind === 'delete';
        if (!execute) return { statements, destructive, executed: false };
        assertMayChange(user, conn, { confirm, destructive, what: 'Deleting keys' });
        await recorded(
          { user, conn, database, text: statements.join('\n') },
          () => ops.applyChange(s, change),
          () => undefined,
        );
        return { statements, destructive, executed: true };
      });
    },
  );

  app.post(
    '/connections/:id/redis/command',
    { schema: { params: idParams, body: redisCommandSchema } },
    async (req) => {
      const user = req.user!;
      const { database, command, confirm } = req.body;
      const conn = await app.connections.get(user.id, req.params.id);
      return app.pool.run(user.id, conn.id, { database }, async (s, d) => {
        const ops = redisOf(d);
        const { write, destructive } = await ops.inspect(s, command);
        if (write) assertMayChange(user, conn, { confirm, destructive, what: 'This command' });
        return recorded(
          { user, conn, database, text: ops.redact(command) },
          () => ops.command(s, command),
          () => undefined,
          (r) => (r.error ? r.text : undefined),
        );
      });
    },
  );
};
