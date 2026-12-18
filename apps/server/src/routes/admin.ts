import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { networkPolicySchema } from '@dbstudio/shared';
import { requireRole } from '../plugins/auth.js';

export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireRole('admin'));

  app.get(
    '/admin/network-policy',
    { schema: { response: { 200: networkPolicySchema } } },
    async () => app.network.get(),
  );

  app.put(
    '/admin/network-policy',
    { schema: { body: networkPolicySchema, response: { 200: networkPolicySchema } } },
    async (req) => {
      await app.network.set(req.body);
      return app.network.get();
    },
  );
};
