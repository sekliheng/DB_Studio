import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { smtpSettingsSchema } from '@treedb/shared';
import { requireRole } from '../plugins/auth.js';

export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireRole('admin'));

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
    await app.smtp.send([req.body.to], '[TreeDB] Test message', 'Notifications are set up.');
    return { ok: true };
  });
};
