import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  objectDdlSchema,
  structureCompareSchema,
  type BackupInfo,
  type BackupObject,
  type StructureCompareResult,
} from '@dbstudio/shared';
import { backups, files, type BackupRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';
import { objectDdl, pathOf } from '../sync/objects.js';
import { compareStructures } from '../sync/structure.js';

const idParams = z.object({ id: z.uuid() });

function toInfo(r: BackupRow, size: number): BackupInfo {
  return {
    id: r.id,
    name: r.name,
    connectionId: r.connectionId ?? undefined,
    connectionName: r.connectionName,
    engine: r.engine,
    database: r.database ?? undefined,
    schema: r.schema ?? undefined,
    objects: r.objects as BackupObject[],
    includeData: r.includeData,
    size,
    createdAt: r.createdAt.toISOString(),
    fileId: r.fileId,
  };
}

/** Structure comparison and the backup list (sync, backup and restore themselves are jobs). */
export const syncRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.post(
    '/sync/structure/compare',
    { schema: { body: structureCompareSchema } },
    async (req): Promise<StructureCompareResult> =>
      compareStructures(
        (connectionId, database, fn) => app.pool.run(req.user!.id, connectionId, { database }, fn),
        req.body,
      ),
  );

  app.post('/sync/structure/ddl', { schema: { body: objectDdlSchema } }, async (req) => {
    const { endpoint, type, name } = req.body;
    const ddl = await app.pool.run(
      req.user!.id,
      endpoint.connectionId,
      { database: endpoint.database },
      (s, d) => objectDdl(d, s, pathOf(endpoint), type, name),
    );
    if (ddl === undefined) throw new HttpError(404, ERROR_CODES.NOT_FOUND, `${name} not found`);
    return { ddl };
  });

  const list = async (ownerId: string, connectionId?: string) => {
    const rows = await app.db
      .select({ b: backups, size: files.size })
      .from(backups)
      .innerJoin(files, eq(files.id, backups.fileId))
      .where(
        connectionId
          ? and(eq(backups.ownerId, ownerId), eq(backups.connectionId, connectionId))
          : eq(backups.ownerId, ownerId),
      )
      .orderBy(desc(backups.createdAt))
      .limit(500);
    return rows.map((r) => toInfo(r.b, r.size));
  };

  app.get(
    '/backups',
    { schema: { querystring: z.object({ connectionId: z.uuid().optional() }) } },
    async (req) => ({ backups: await list(req.user!.id, req.query.connectionId) }),
  );

  app.get('/backups/:id', { schema: { params: idParams } }, async (req) => {
    const found = (await list(req.user!.id)).find((b) => b.id === req.params.id);
    if (!found) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Backup not found');
    return { backup: found };
  });

  app.delete('/backups/:id', { schema: { params: idParams } }, async (req, reply) => {
    const [row] = await app.db
      .select()
      .from(backups)
      .where(and(eq(backups.id, req.params.id), eq(backups.ownerId, req.user!.id)));
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Backup not found');
    // Deleting the file removes the backup row too (cascade).
    await app.db.delete(backups).where(eq(backups.id, row.id));
    await app.files.delete(req.user!.id, row.fileId).catch(() => undefined);
    return reply.status(204).send();
  });
};
