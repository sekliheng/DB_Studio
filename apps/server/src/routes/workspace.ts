import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { eq } from 'drizzle-orm';
import { workspaceResponseSchema, workspaceStateSchema } from '@dbstudio/shared';
import { z } from 'zod';
import { workspaces } from '../db/schema.js';
import { requireAuth } from '../plugins/auth.js';

/** The user's open tabs, so they come back in any browser. */
export const workspaceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.get('/workspace', { schema: { response: { 200: workspaceResponseSchema } } }, async (req) => {
    const [row] = await app.db.select().from(workspaces).where(eq(workspaces.userId, req.user!.id));
    const state = workspaceStateSchema.safeParse(row?.state);
    return row && state.success
      ? { state: state.data, updatedAt: row.updatedAt.toISOString() }
      : { state: null, updatedAt: null };
  });

  app.put(
    '/workspace',
    {
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        body: workspaceStateSchema,
        response: { 200: z.object({ updatedAt: z.string() }) },
      },
    },
    async (req) => {
      const updatedAt = new Date();
      await app.db
        .insert(workspaces)
        .values({ userId: req.user!.id, state: req.body, updatedAt })
        .onConflictDoUpdate({ target: workspaces.userId, set: { state: req.body, updatedAt } });
      return { updatedAt: updatedAt.toISOString() };
    },
  );
};
