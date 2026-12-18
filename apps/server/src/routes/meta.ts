import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getDriver, registeredEngines } from '@dbstudio/drivers';
import { ERROR_CODES } from '@dbstudio/shared';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const OBJECT_TYPES = [
  'table',
  'view',
  'materializedView',
  'function',
  'procedure',
  'trigger',
  'event',
  'sequence',
  'index',
  'package',
  'synonym',
  'user',
  'role',
  'collection',
  'key',
] as const;

const idParams = z.object({ id: z.uuid() });
const pathQuery = z.object({
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
});
const objectQuery = pathQuery.extend({
  type: z.enum(OBJECT_TYPES),
  name: z.string().min(1).max(256),
  parent: z.string().max(256).optional(),
  signature: z.string().max(2000).optional(),
});

/** Read-only catalog browsing. Every call goes through the pooled "meta" session. */
export const metaRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.get('/drivers', async () => ({
    drivers: registeredEngines().map((engine) => ({
      engine,
      capabilities: getDriver(engine).capabilities,
      privileges: getDriver(engine).privileges,
    })),
  }));

  const run = <T>(
    userId: string,
    id: string,
    database: string | undefined,
    fn: Parameters<typeof app.pool.run<T>>[3],
  ) => app.pool.run(userId, id, { database }, fn);

  app.get('/connections/:id/meta/info', { schema: { params: idParams } }, async (req) =>
    run(req.user!.id, req.params.id, undefined, async (s, d) => ({
      server: await d.getServerInfo(s),
      capabilities: d.capabilities,
    })),
  );

  app.get('/connections/:id/meta/databases', { schema: { params: idParams } }, async (req) =>
    run(req.user!.id, req.params.id, undefined, async (s, d) => ({
      databases: await d.listDatabases(s),
    })),
  );

  app.get(
    '/connections/:id/meta/schemas',
    { schema: { params: idParams, querystring: pathQuery } },
    async (req) =>
      run(req.user!.id, req.params.id, req.query.database, async (s, d) => ({
        schemas: d.capabilities.schemas ? await d.listSchemas(s, req.query.database) : [],
      })),
  );

  app.get(
    '/connections/:id/meta/objects',
    { schema: { params: idParams, querystring: pathQuery.extend({ type: z.enum(OBJECT_TYPES) }) } },
    async (req) =>
      run(req.user!.id, req.params.id, req.query.database, async (s, d) => {
        const { type, ...path } = req.query;
        if (![...d.capabilities.objectTypes, ...d.capabilities.serverObjectTypes].includes(type)) {
          throw new HttpError(400, ERROR_CODES.NOT_SUPPORTED, `${d.engine} has no ${type} objects`);
        }
        return { objects: await d.listObjects(s, path, type) };
      }),
  );

  app.get(
    '/connections/:id/meta/table',
    {
      schema: {
        params: idParams,
        querystring: pathQuery.extend({ name: z.string().min(1).max(256) }),
      },
    },
    async (req) =>
      run(req.user!.id, req.params.id, req.query.database, async (s, d) => ({
        table: await d.getTableStructure(s, req.query),
      })),
  );

  app.get(
    '/connections/:id/meta/ddl',
    { schema: { params: idParams, querystring: objectQuery } },
    async (req) =>
      run(req.user!.id, req.params.id, req.query.database, async (s, d) => ({
        ddl: await d.getDDL(s, req.query),
      })),
  );
};
