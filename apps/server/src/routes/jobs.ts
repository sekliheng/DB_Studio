import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defaultTypeMap, fromGeneric } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  importInspectSchema,
  JOB_KINDS,
  jobSpecSchema,
  MAX_UPLOAD_BYTES,
  saveProfileSchema,
  startJobSchema,
  typeMapQuerySchema,
  type Engine,
  type ImportInspectResult,
  type JobKind,
  type ItemSharing,
  type JobProfile,
  type TypeMapResult,
} from '@dbstudio/shared';
import { jobProfiles, type JobProfileRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { openRecords, type RawValue } from '../jobs/formats/readers.js';
import { detectFields, genericFor, previewText } from '../jobs/formats/values.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const SAMPLE_ROWS = 1000;
const PREVIEW_ROWS = 50;

const toProfile = (r: JobProfileRow, sharing: ItemSharing): JobProfile => ({
  ...sharing,
  id: r.id,
  kind: r.kind as JobKind,
  name: r.name,
  spec: r.spec as JobProfile['spec'],
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

/**
 * Only its owner edits a profile, also in a shared project: the owner's schedules may run it
 * without asking again.
 */
const ownProfile = (s: ItemSharing): ItemSharing => ({ ...s, canEdit: s.mine });

/** RFC 6266 attachment header with a UTF-8 file name and an ASCII fallback. */
function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Files, background jobs (export / import / transfer), wizard helpers and saved profiles. */
export const jobRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  // Uploads stream straight to disk; the body is never buffered.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) =>
    done(null, payload),
  );

  /* ---------- files ---------- */
  app.put(
    '/files',
    {
      bodyLimit: MAX_UPLOAD_BYTES,
      schema: { querystring: z.object({ name: z.string().min(1).max(256) }) },
    },
    async (req, reply) => {
      if (req.headers['content-type'] !== 'application/octet-stream')
        throw new HttpError(
          415,
          ERROR_CODES.VALIDATION,
          'Send the file as application/octet-stream',
        );
      const file = await app.files.upload(
        req.user!.id,
        req.query.name,
        req.body as NodeJS.ReadableStream as never,
      );
      return reply.status(201).send({ file });
    },
  );

  app.get('/files/:id', { schema: { params: idParams } }, async (req, reply) => {
    const row = await app.files.get(req.user!.id, req.params.id);
    reply
      .header('content-type', 'application/octet-stream')
      .header('content-length', String(row.size))
      .header('content-disposition', attachment(row.name))
      .header('cache-control', 'no-store');
    return reply.send(app.files.open(row.id));
  });

  app.delete('/files/:id', { schema: { params: idParams } }, async (req, reply) => {
    await app.files.delete(req.user!.id, req.params.id);
    return reply.status(204).send();
  });

  /* ---------- wizard helpers ---------- */
  app.post('/import/inspect', { schema: { body: importInspectSchema } }, async (req) => {
    const { fileId, format, options, connectionId } = req.body;
    const engine = connectionId
      ? ((await app.connections.get(req.user!.id, connectionId)).engine as Engine)
      : undefined;
    const file = await app.files.get(req.user!.id, fileId);
    if (format === 'sql')
      return { fields: [], rows: [], sampled: 0, more: false } satisfies ImportInspectResult;
    let src;
    try {
      src = await openRecords(app.files.pathOf(file.id), format, options);
    } catch (err) {
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        `Cannot read the file: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const rows: RawValue[][] = [];
    let more = false;
    try {
      for await (const r of src.records) {
        if (rows.length >= SAMPLE_ROWS) {
          more = true;
          break;
        }
        rows.push(r);
      }
    } catch (err) {
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        `Cannot read the file: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      await src.records.return(undefined);
    }
    return {
      fields: detectFields(src.fields, rows, options).map((f) =>
        engine ? { ...f, suggested: fromGeneric(engine, genericFor(f)) } : f,
      ),
      rows: rows.slice(0, PREVIEW_ROWS).map((r) => r.map(previewText)),
      sheets: src.sheets,
      sampled: rows.length,
      more,
    } satisfies ImportInspectResult;
  });

  app.post('/transfer/types', { schema: { body: typeMapQuerySchema } }, async (req) => {
    const { source, target, tables } = req.body;
    const user = req.user!.id;
    const dst = await app.pool.run(
      user,
      target.connectionId,
      { database: target.database },
      async (_s, d) => d,
    );
    const columns = await app.pool.run(
      user,
      source.connectionId,
      { database: source.database },
      async (s, d) => {
        const all = [];
        for (const name of tables) {
          const t = await d.getTableStructure(s, {
            database: source.database,
            schema: source.schema,
            name,
          });
          all.push(...t.columns);
        }
        return { cols: all, engine: d.engine };
      },
    );
    return {
      defaults: defaultTypeMap(columns.engine, dst.engine, columns.cols),
      targetTypes: dst.capabilities.dataTypes,
    } satisfies TypeMapResult;
  });

  /* ---------- jobs ---------- */
  const jobUser = (req: {
    user?: { id: string; role: 'admin' | 'developer' | 'viewer' } | null;
  }) => ({
    id: req.user!.id,
    role: req.user!.role,
  });

  app.get('/jobs', async (req) => ({ jobs: await app.jobs.list(req.user!.id) }));

  app.get('/jobs/:id', { schema: { params: idParams } }, async (req) => ({
    job: await app.jobs.get(req.user!.id, req.params.id),
  }));

  app.post('/jobs/preview', { schema: { body: jobSpecSchema } }, async (req) => ({
    preview: await app.jobs.preview(jobUser(req), req.body),
  }));

  app.post('/jobs', { schema: { body: startJobSchema } }, async (req, reply) => {
    const job = await app.jobs.start(jobUser(req), req.body);
    return reply.status(202).send({ job });
  });

  app.post('/jobs/:id/cancel', { schema: { params: idParams } }, async (req, reply) => {
    await app.jobs.cancel(req.user!.id, req.params.id);
    return reply.status(204).send();
  });

  app.delete('/jobs/:id', { schema: { params: idParams } }, async (req, reply) => {
    await app.jobs.delete(req.user!.id, req.params.id);
    return reply.status(204).send();
  });

  /* ---------- saved profiles ---------- */
  app.get(
    '/profiles',
    {
      schema: {
        querystring: z.object({ kind: z.enum(JOB_KINDS).optional() }),
      },
    },
    async (req) => {
      const conds = [app.projects.canSee(jobProfiles, req.user!.id)];
      if (req.query.kind) conds.push(eq(jobProfiles.kind, req.query.kind));
      const rows = await app.db
        .select()
        .from(jobProfiles)
        .where(and(...conds))
        .orderBy(desc(jobProfiles.updatedAt));
      const sharing = await app.projects.sharing(req.user!.id);
      return { profiles: rows.map((r) => toProfile(r, ownProfile(sharing(r)))) };
    },
  );

  app.post('/profiles', { schema: { body: saveProfileSchema } }, async (req, reply) => {
    const [row] = await app.db
      .insert(jobProfiles)
      .values({
        ownerId: req.user!.id,
        kind: req.body.kind,
        name: req.body.name,
        spec: req.body.spec,
      })
      .returning();
    return reply
      .status(201)
      .send({ profile: toProfile(row!, (await app.projects.sharing(req.user!.id))(row!)) });
  });

  app.put(
    '/profiles/:id',
    { schema: { params: idParams, body: saveProfileSchema } },
    async (req) => {
      const [row] = await app.db
        .update(jobProfiles)
        .set({
          kind: req.body.kind,
          name: req.body.name,
          spec: req.body.spec,
          updatedAt: new Date(),
        })
        .where(and(eq(jobProfiles.id, req.params.id), eq(jobProfiles.ownerId, req.user!.id)))
        .returning();
      if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Profile not found');
      return { profile: toProfile(row, (await app.projects.sharing(req.user!.id))(row)) };
    },
  );

  app.delete('/profiles/:id', { schema: { params: idParams } }, async (req, reply) => {
    await app.db
      .delete(jobProfiles)
      .where(and(eq(jobProfiles.id, req.params.id), eq(jobProfiles.ownerId, req.user!.id)));
    return reply.status(204).send();
  });

  /** Run a saved profile again (import profiles need their file to still exist). */
  app.post(
    '/profiles/:id/run',
    {
      schema: {
        params: idParams,
        body: z.object({ confirm: z.boolean().default(false) }).default({ confirm: false }),
      },
    },
    async (req, reply) => {
      const [row] = await app.db
        .select()
        .from(jobProfiles)
        .where(
          and(eq(jobProfiles.id, req.params.id), app.projects.canSee(jobProfiles, req.user!.id)),
        );
      if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Profile not found');
      const spec = jobSpecSchema.parse({ kind: row.kind, spec: row.spec });
      const job = await app.jobs.start(
        jobUser(req),
        { ...spec, confirm: req.body.confirm, title: row.name },
        row.id,
      );
      return reply.status(202).send({ job });
    },
  );
};
