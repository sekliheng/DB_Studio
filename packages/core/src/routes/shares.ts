import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  connectionShareSchema,
  shareConnectionSchema,
  type ConnectionShare,
  type ShareLevel,
} from '@dbstudio/shared';
import { connectionShares, projectMembers, projects, users } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const listResponse = z.object({ shares: z.array(connectionShareSchema) });

/** Who else may use a connection. Only its owner sees and changes this. */
export const shareRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  const list = async (connectionId: string): Promise<{ shares: ConnectionShare[] }> => {
    const rows = await app.db
      .select({
        id: connectionShares.id,
        level: connectionShares.level,
        user: { id: users.id, email: users.email, displayName: users.displayName },
        project: { id: projects.id, name: projects.name },
      })
      .from(connectionShares)
      .leftJoin(users, eq(connectionShares.userId, users.id))
      .leftJoin(projects, eq(connectionShares.projectId, projects.id))
      .where(eq(connectionShares.connectionId, connectionId))
      .orderBy(connectionShares.createdAt);
    return { shares: rows.map((r) => ({ ...r, level: r.level as ShareLevel })) };
  };

  /** Open sessions keep their old rights, so they are closed when a share changes. */
  const closeSessions = async (
    connectionId: string,
    share: { userId: string | null; projectId: string | null },
  ) => {
    if (share.userId) await app.pool.closeConnection(connectionId, share.userId);
    if (!share.projectId) return;
    const people = await app.db
      .select({ id: projectMembers.userId })
      .from(projectMembers)
      .where(eq(projectMembers.projectId, share.projectId));
    const [project] = await app.db
      .select({ id: projects.ownerId })
      .from(projects)
      .where(eq(projects.id, share.projectId));
    for (const p of project ? [...people, project] : people)
      await app.pool.closeConnection(connectionId, p.id);
  };

  app.get(
    '/connections/:id/shares',
    { schema: { params: idParams, response: { 200: listResponse } } },
    async (req) => {
      await app.connections.getOwned(req.user!.id, req.params.id);
      return list(req.params.id);
    },
  );

  /** Share with a person or a project; again with another level changes it. */
  app.post(
    '/connections/:id/shares',
    { schema: { params: idParams, body: shareConnectionSchema, response: { 200: listResponse } } },
    async (req) => {
      const userId = req.user!.id;
      const conn = await app.connections.getOwned(userId, req.params.id);
      const { email, projectId, level } = req.body;
      const target: { userId: string | null; projectId: string | null } = {
        userId: null,
        projectId: null,
      };
      if (projectId) {
        target.projectId = (await app.projects.get(userId, projectId)).id;
      } else {
        const [person] = await app.db.select().from(users).where(eq(users.email, email!));
        if (!person)
          throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'No account uses this e-mail address');
        if (person.id === userId)
          throw new HttpError(409, ERROR_CODES.CONFLICT, 'You already own this connection');
        target.userId = person.id;
      }
      await app.db
        .insert(connectionShares)
        .values({ connectionId: conn.id, ...target, level })
        .onConflictDoUpdate({
          target: [
            connectionShares.connectionId,
            projectId ? connectionShares.projectId : connectionShares.userId,
          ],
          set: { level },
        });
      await closeSessions(conn.id, target);
      return list(conn.id);
    },
  );

  app.delete(
    '/connections/:id/shares/:shareId',
    {
      schema: {
        params: z.object({ id: z.uuid(), shareId: z.uuid() }),
        response: { 200: listResponse },
      },
    },
    async (req) => {
      await app.connections.getOwned(req.user!.id, req.params.id);
      const [row] = await app.db
        .delete(connectionShares)
        .where(
          and(
            eq(connectionShares.id, req.params.shareId),
            eq(connectionShares.connectionId, req.params.id),
          ),
        )
        .returning();
      if (row) await closeSessions(req.params.id, row);
      return list(req.params.id);
    },
  );
};
