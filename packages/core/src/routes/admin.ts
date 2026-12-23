import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { networkPolicySchema, smtpSettingsSchema } from '@dbstudio/shared';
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

  /** Mail server for automation notifications (password never returned). */
  app.get('/admin/smtp', async () => ({ smtp: await app.smtp.get() }));

  app.put(
    '/admin/smtp',
    { schema: { body: z.object({ smtp: smtpSettingsSchema.nullable() }) } },
    async (req) => {
      await app.smtp.set(req.body.smtp);
      return { smtp: await app.smtp.get() };
    },
  );

  app.post('/admin/smtp/test', { schema: { body: z.object({ to: z.email() }) } }, async (req) => {
    await app.smtp.send([req.body.to], '[DBStudio] Test message', 'Notifications are set up.');
    return { ok: true };
  });
};
