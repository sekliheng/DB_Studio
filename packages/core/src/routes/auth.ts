import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { meResponseSchema } from '@treedb/shared';
import { requireAuth, toPublicUser } from '../plugins/auth.js';

/**
 * The signed-in user. The desktop shell signs the one local user in with a session cookie; there
 * is no password sign-in, registration or sign-out (D66).
 */
export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/auth/me',
    { preHandler: requireAuth, schema: { response: { 200: meResponseSchema } } },
    async (req) => ({ user: toPublicUser(req.user!) }),
  );
};
