import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  generatePlanRequestSchema,
  generateSpecSchema,
  type GeneratePlan,
  type GeneratePreview,
} from '@dbstudio/shared';
import { previewRows } from '../generate/executor.js';
import { dependencyOrder, suggestTable } from '../generate/suggest.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });

/** Test data generator: suggested generators per column, and sample rows. Runs are jobs. */
export const generateRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.post(
    '/connections/:id/generate/plan',
    { schema: { params: idParams, body: generatePlanRequestSchema } },
    async (req): Promise<GeneratePlan> => {
      const user = req.user!;
      const { database, schema, tables } = req.body;
      return app.pool.run(user.id, req.params.id, { database }, async (s, d) => {
        const out = [];
        for (const name of tables)
          out.push(
            suggestTable(d.engine, await d.getTableStructure(s, { database, schema, name })),
          );
        return { tables: dependencyOrder(out) };
      });
    },
  );

  app.post(
    '/connections/:id/generate/preview',
    { schema: { params: idParams, body: generateSpecSchema.omit({ connectionId: true }) } },
    async (req): Promise<GeneratePreview> => {
      const user = req.user!;
      const spec = { ...req.body, connectionId: req.params.id };
      return app.pool.run(user.id, req.params.id, { database: spec.database }, (s, d) =>
        previewRows(spec, s, d),
      );
    },
  );
};
