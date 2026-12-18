import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  meResponseSchema,
  updateUserRoleRequestSchema,
  usersListResponseSchema,
} from '@dbstudio/shared';
import { users } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireRole, toPublicUser } from '../plugins/auth.js';

export const userRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireRole('admin'));

  app.get('/users', { schema: { response: { 200: usersListResponseSchema } } }, async () => {
    const rows = await app.db.select().from(users).orderBy(asc(users.createdAt));
    return { users: rows.map(toPublicUser) };
  });

  app.patch(
    '/users/:id/role',
    {
      schema: {
        params: z.object({ id: z.uuid() }),
        body: updateUserRoleRequestSchema,
        response: { 200: meResponseSchema },
      },
    },
    async (req) => {
      if (req.params.id === req.user!.id && req.body.role !== 'admin') {
        throw new HttpError(409, ERROR_CODES.CONFLICT, 'You cannot remove your own admin role');
      }
      const [row] = await app.db
        .update(users)
        .set({ role: req.body.role, updatedAt: new Date() })
        .where(eq(users.id, req.params.id))
        .returning();
      if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'User not found');
      return { user: toPublicUser(row) };
    },
  );
};
