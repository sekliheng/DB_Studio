import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { healthResponseSchema } from '@dbstudio/shared';
import { APP_VERSION } from '../version.js';

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/health', { schema: { response: { 200: healthResponseSchema } } }, async () => ({
    status: 'ok' as const,
    version: APP_VERSION,
    appDb: app.appDb.kind,
    time: new Date().toISOString(),
  }));
};
