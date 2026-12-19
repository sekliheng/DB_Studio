import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  projectDetailSchema,
  projectInputSchema,
  projectMemberInputSchema,
  projectSummarySchema,
  sharedItemKindSchema,
  type DashboardItem,
  type ProjectDetail,
  type ProjectRole,
  type ProjectSummary,
  type ShareLevel,
  type SharedItem,
  type SharedItemKind,
} from '@dbstudio/shared';
import {
  charts,
  connectionShares,
  connections,
  dashboards,
  jobProfiles,
  models,
  projectMembers,
  projects,
  savedQueries,
  users,
  type ProjectRow,
} from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const memberParams = z.object({ id: z.uuid(), userId: z.uuid() });
const detailResponse = z.object({ project: projectDetailSchema });

const TABLES = {
  query: savedQueries,
  model: models,
  chart: charts,
  dashboard: dashboards,
  profile: jobProfiles,
} satisfies Record<SharedItemKind, unknown>;
const KINDS = Object.keys(TABLES) as SharedItemKind[];

/** Shared projects: their members, and what is placed in them. */
export const projectRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  const summaries = async (userId: string, id?: string): Promise<ProjectSummary[]> => {
    const rows = await app.db
      .select({ project: projects, ownerName: users.displayName })
      .from(projects)
      .innerJoin(users, eq(projects.ownerId, users.id))
      .where(
        and(inArray(projects.id, app.projects.ids(userId)), id ? eq(projects.id, id) : undefined),
      )
      .orderBy(asc(projects.name));
    if (!rows.length) return [];
    const ids = rows.map((r) => r.project.id);
    const counts = await app.db
      .select({ id: projectMembers.projectId, n: count() })
      .from(projectMembers)
      .where(inArray(projectMembers.projectId, ids))
      .groupBy(projectMembers.projectId);
    const roles = await app.db
      .select()
      .from(projectMembers)
      .where(and(eq(projectMembers.userId, userId), inArray(projectMembers.projectId, ids)));
    return rows.map(({ project, ownerName }) => ({
      id: project.id,
      name: project.name,
      role:
        project.ownerId === userId
          ? 'owner'
          : (roles.find((r) => r.projectId === project.id)!.role as ProjectRole),
      ownerName,
      members: (counts.find((c) => c.id === project.id)?.n ?? 0) + 1,
    }));
  };

  const detail = async (userId: string, id: string): Promise<{ project: ProjectDetail }> => {
    await app.projects.get(userId, id);
    const [summary] = await summaries(userId, id);
    const [people, shared, ...items] = await Promise.all([
      app.db
        .select({
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          role: projectMembers.role,
        })
        .from(projectMembers)
        .innerJoin(users, eq(projectMembers.userId, users.id))
        .where(eq(projectMembers.projectId, id))
        .orderBy(asc(users.displayName)),
      app.db
        .select({ id: connections.id, name: connections.name, level: connectionShares.level })
        .from(connectionShares)
        .innerJoin(connections, eq(connectionShares.connectionId, connections.id))
        .where(eq(connectionShares.projectId, id))
        .orderBy(asc(connections.name)),
      ...KINDS.map(async (kind): Promise<SharedItem[]> => {
        const table = TABLES[kind];
        const rows = await app.db
          .select({
            id: table.id,
            name: table.name,
            updatedAt: table.updatedAt,
            ownerName: users.displayName,
          })
          .from(table)
          .innerJoin(users, eq(table.ownerId, users.id))
          .where(eq(table.projectId, id))
          .orderBy(asc(table.name));
        return rows.map((r) => ({ kind, ...r, updatedAt: r.updatedAt.toISOString() }));
      }),
    ]);
    return {
      project: {
        ...summary!,
        people: people.map((p) => ({ ...p, role: p.role as ProjectRole })),
        connections: shared.map((c) => ({ ...c, level: c.level as ShareLevel })),
        items: items.flat(),
      },
    };
  };

  app.get(
    '/projects',
    { schema: { response: { 200: z.object({ projects: z.array(projectSummarySchema) }) } } },
    async (req) => ({ projects: await summaries(req.user!.id) }),
  );

  app.get(
    '/projects/:id',
    { schema: { params: idParams, response: { 200: detailResponse } } },
    async (req) => detail(req.user!.id, req.params.id),
  );

  app.post(
    '/projects',
    { schema: { body: projectInputSchema, response: { 201: detailResponse } } },
    async (req, reply) => {
      const [row] = await app.db
        .insert(projects)
        .values({ ownerId: req.user!.id, name: req.body.name })
        .returning();
      return reply.status(201).send(await detail(req.user!.id, row!.id));
    },
  );

  app.patch(
    '/projects/:id',
    { schema: { params: idParams, body: projectInputSchema, response: { 200: detailResponse } } },
    async (req) => {
      await app.projects.own(req.user!.id, req.params.id);
      await app.db
        .update(projects)
        .set({ name: req.body.name })
        .where(eq(projects.id, req.params.id));
      return detail(req.user!.id, req.params.id);
    },
  );

  /** Close what a person opened through the project's connection shares. */
  const closeFor = async (projectId: string, userId: string) => {
    const shared = await app.db
      .select({ id: connectionShares.connectionId })
      .from(connectionShares)
      .where(eq(connectionShares.projectId, projectId));
    for (const c of shared) await app.pool.closeConnection(c.id, userId);
  };

  /** Deleting a project keeps its items: each goes back to the person who created it. */
  app.delete('/projects/:id', { schema: { params: idParams } }, async (req, reply) => {
    const project = await app.projects.own(req.user!.id, req.params.id);
    const people = await app.db
      .select({ id: projectMembers.userId })
      .from(projectMembers)
      .where(eq(projectMembers.projectId, project.id));
    for (const p of [...people, { id: project.ownerId }]) await closeFor(project.id, p.id);
    await app.db.delete(projects).where(eq(projects.id, project.id));
    return reply.status(204).send();
  });

  /* ---------- members ---------- */

  app.post(
    '/projects/:id/members',
    {
      schema: {
        params: idParams,
        body: projectMemberInputSchema,
        response: { 200: detailResponse },
      },
    },
    async (req) => {
      const project = await app.projects.own(req.user!.id, req.params.id);
      const [person] = await app.db.select().from(users).where(eq(users.email, req.body.email));
      if (!person)
        throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'No account uses this e-mail address');
      if (person.id === project.ownerId)
        throw new HttpError(409, ERROR_CODES.CONFLICT, 'The owner is already in the project');
      await app.db
        .insert(projectMembers)
        .values({ projectId: project.id, userId: person.id, role: req.body.role })
        .onConflictDoUpdate({
          target: [projectMembers.projectId, projectMembers.userId],
          set: { role: req.body.role },
        });
      return detail(req.user!.id, project.id);
    },
  );

  /** The person's own items and connections leave the project with them. */
  const removeMember = async (project: ProjectRow, userId: string) => {
    await closeFor(project.id, userId);
    await app.db.transaction(async (tx) => {
      await tx
        .delete(projectMembers)
        .where(and(eq(projectMembers.projectId, project.id), eq(projectMembers.userId, userId)));
      for (const kind of KINDS) {
        const table = TABLES[kind];
        await tx
          .update(table)
          .set({ projectId: null })
          .where(and(eq(table.projectId, project.id), eq(table.ownerId, userId)));
      }
      const own = tx
        .select({ id: connections.id })
        .from(connections)
        .where(eq(connections.ownerId, userId));
      await tx
        .delete(connectionShares)
        .where(
          and(
            eq(connectionShares.projectId, project.id),
            inArray(connectionShares.connectionId, own),
          ),
        );
    });
  };

  app.delete(
    '/projects/:id/members/:userId',
    { schema: { params: memberParams } },
    async (req, reply) => {
      const me = req.user!.id;
      // Members may leave; removing someone else is up to the owner.
      const project =
        req.params.userId === me
          ? await app.projects.get(me, req.params.id)
          : await app.projects.own(me, req.params.id);
      if (req.params.userId === project.ownerId)
        throw new HttpError(
          409,
          ERROR_CODES.CONFLICT,
          'The owner cannot leave; delete the project',
        );
      await removeMember(project, req.params.userId);
      return reply.status(204).send();
    },
  );

  /* ---------- items ---------- */

  /** Place one's own item in a project, or take it out (`projectId: null`). */
  app.put(
    '/shared-items/:kind/:id',
    {
      schema: {
        params: z.object({ kind: sharedItemKindSchema, id: z.uuid() }),
        body: z.object({ projectId: z.uuid().nullable() }),
      },
    },
    async (req, reply) => {
      const userId = req.user!.id;
      const { projectId } = req.body;
      if (projectId) await app.projects.assertEditor(userId, projectId);
      const table = TABLES[req.params.kind];
      const [row] = await app.db
        .update(table)
        .set({ projectId })
        .where(and(eq(table.id, req.params.id), eq(table.ownerId, userId)))
        .returning({ id: table.id });
      if (!row)
        throw new HttpError(
          404,
          ERROR_CODES.NOT_FOUND,
          'Only the person who created it can share it',
        );
      if (req.params.kind === 'dashboard' && projectId) {
        // A dashboard is useless without its charts: share the owner's unshared ones with it.
        const [d] = await app.db.select().from(dashboards).where(eq(dashboards.id, row.id));
        const chartIds = (d!.items as DashboardItem[]).map((i) => i.chartId);
        if (chartIds.length)
          await app.db
            .update(charts)
            .set({ projectId })
            .where(
              and(
                inArray(charts.id, chartIds),
                eq(charts.ownerId, userId),
                isNull(charts.projectId),
              ),
            );
      }
      return reply.status(204).send();
    },
  );
};
