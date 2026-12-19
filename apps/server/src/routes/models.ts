import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDriver } from '@dbstudio/drivers';
import {
  builderSqlSchema,
  convertModelSchema,
  modelCompareSchema,
  modelDdlSchema,
  reverseEngineerSchema,
  saveModelSchema,
  ERROR_CODES,
  type Engine,
  type ItemSharing,
  type ModelDdlResult,
  type ModelDetail,
  type ModelDocument,
  type ModelSummary,
  type StructureCompareResult,
} from '@dbstudio/shared';
import { checkModel } from '@dbstudio/sql-tools';
import { models, type ModelRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';
import { compareModel, convertModel, forwardScript, reverseEngineer } from '../models/model-sql.js';
import { loadModel } from '../models/model-sync.js';
import { pathOf } from '../sync/objects.js';

const idParams = z.object({ id: z.uuid() });

type Sharing = (row: { ownerId: string; projectId: string | null }) => ItemSharing;
const summary = (r: ModelRow, sharing: Sharing): ModelSummary => ({
  ...sharing(r),
  id: r.id,
  name: r.name,
  engine: r.engine as Engine,
  entities: (r.document as ModelDocument).entities.length,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});
const detail = (r: ModelRow, sharing: Sharing): ModelDetail => ({
  ...summary(r, sharing),
  document: r.document as ModelDocument,
});

const PROBLEM_TEXT: Record<string, string> = {
  duplicateTable: 'two tables are named',
  duplicateColumn: 'duplicate column',
  noColumns: 'table has no columns:',
  relationshipColumns: 'relationship has no valid column pairs:',
  junctionNeedsKeys: 'N:M relationship needs a primary key on both tables:',
};

/** Data models (ER diagrams) and the visual query builder's SQL rendering. */
export const modelRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.get('/models', async (req) => {
    const rows = await app.db
      .select()
      .from(models)
      .where(app.projects.canSee(models, req.user!.id))
      .orderBy(desc(models.updatedAt))
      .limit(1000);
    const sharing = await app.projects.sharing(req.user!.id);
    return { models: rows.map((r) => summary(r, sharing)) };
  });

  app.get('/models/:id', { schema: { params: idParams } }, async (req) => {
    const row = await loadModel(app.db, req.user!.id, req.params.id);
    return { model: detail(row, await app.projects.sharing(req.user!.id)) };
  });

  app.post('/models', { schema: { body: saveModelSchema } }, async (req, reply) => {
    const [row] = await app.db
      .insert(models)
      .values({
        ownerId: req.user!.id,
        name: req.body.name,
        engine: req.body.document.engine,
        document: req.body.document,
      })
      .returning();
    return reply
      .status(201)
      .send({ model: detail(row!, await app.projects.sharing(req.user!.id)) });
  });

  app.put('/models/:id', { schema: { params: idParams, body: saveModelSchema } }, async (req) => {
    await loadModel(app.db, req.user!.id, req.params.id);
    const [row] = await app.db
      .update(models)
      .set({
        name: req.body.name,
        engine: req.body.document.engine,
        document: req.body.document,
        updatedAt: new Date(),
      })
      .where(and(eq(models.id, req.params.id), app.projects.canEdit(models, req.user!.id)))
      .returning();
    if (!row)
      throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'You can view this model but not change it');
    return { model: detail(row, await app.projects.sharing(req.user!.id)) };
  });

  app.delete('/models/:id', { schema: { params: idParams } }, async (req, reply) => {
    const [row] = await app.db
      .delete(models)
      .where(and(eq(models.id, req.params.id), eq(models.ownerId, req.user!.id)))
      .returning();
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Model not found');
    return reply.status(204).send();
  });

  app.post('/models/reverse', { schema: { body: reverseEngineerSchema } }, async (req) => {
    const { source, tables } = req.body;
    const document = await app.pool.run(
      req.user!.id,
      source.connectionId,
      { database: source.database },
      (s, d) => reverseEngineer(d, s, pathOf(source), tables),
    );
    return { document };
  });

  app.post(
    '/models/ddl',
    { schema: { body: modelDdlSchema } },
    async (req): Promise<ModelDdlResult> => {
      const doc = req.body.document;
      const problems = checkModel(doc).map((p) => `Model: ${PROBLEM_TEXT[p.code]} ${p.subject}`);
      const plan = forwardScript(doc);
      return {
        statements: plan.steps.flatMap((s) => s.statements),
        warnings: [...problems, ...plan.warnings],
      };
    },
  );

  app.post('/models/convert', { schema: { body: convertModelSchema } }, async (req) => ({
    document: convertModel(req.body.document, req.body.engine),
  }));

  app.post(
    '/models/:id/compare',
    { schema: { params: idParams, body: modelCompareSchema } },
    async (req): Promise<StructureCompareResult> => {
      const row = await loadModel(app.db, req.user!.id, req.params.id);
      const { target } = req.body;
      return app.pool.run(
        req.user!.id,
        target.connectionId,
        { database: target.database },
        (s, d) => compareModel(row.document, d, s, pathOf(target)),
      );
    },
  );

  app.post(
    '/connections/:id/builder/sql',
    { schema: { params: idParams, body: builderSqlSchema } },
    async (req) => {
      const conn = await app.connections.get(req.user!.id, req.params.id);
      return { sql: getDriver(conn.engine as Engine).buildQuery(req.body.query) };
    },
  );
};
