import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  acceptInvitationSchema,
  createInvitationSchema,
  invitationCreatedSchema,
  invitationSchema,
  invitationTokenSchema,
  meResponseSchema,
  type Invitation,
} from '@dbstudio/shared';
import { invitations, users, type InvitationRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireRole, setSessionCookie, toPublicUser } from '../plugins/auth.js';
import { randomToken, sha256Hex } from '../security/crypto.js';
import { hashPassword } from '../security/password.js';

const TTL_MS = 7 * 24 * 3600_000;

const toInvitation = (r: InvitationRow): Invitation => ({
  id: r.id,
  email: r.email,
  role: r.role,
  createdAt: r.createdAt.toISOString(),
  expiresAt: r.expiresAt.toISOString(),
});

/** Admins invite people by link; the link works once, for one address, also when registration is closed. */
export const invitationRoutes: FastifyPluginAsyncZod = async (app) => {
  const admin = requireRole('admin');
  const rateLimit = { rateLimit: { max: app.config.AUTH_RATE_LIMIT, timeWindow: '1 minute' } };

  app.get(
    '/invitations',
    {
      preHandler: admin,
      schema: { response: { 200: z.object({ invitations: z.array(invitationSchema) }) } },
    },
    async () => {
      const rows = await app.db.select().from(invitations).orderBy(desc(invitations.createdAt));
      return { invitations: rows.map(toInvitation) };
    },
  );

  /** Inviting an address again replaces its old link. */
  app.post(
    '/invitations',
    {
      preHandler: admin,
      schema: { body: createInvitationSchema, response: { 201: invitationCreatedSchema } },
    },
    async (req, reply) => {
      if (app.config.APP_MODE === 'desktop')
        throw new HttpError(400, ERROR_CODES.NOT_SUPPORTED, 'The desktop app has one user');
      const { email, role } = req.body;
      const [existing] = await app.db.select().from(users).where(eq(users.email, email));
      if (existing)
        throw new HttpError(409, ERROR_CODES.CONFLICT, 'An account with this email already exists');
      const token = randomToken(32);
      const values = {
        role,
        tokenHash: sha256Hex(token),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + TTL_MS),
      };
      const [row] = await app.db
        .insert(invitations)
        .values({ email, ...values })
        .onConflictDoUpdate({ target: invitations.email, set: values })
        .returning();
      return reply.status(201).send({ invitation: toInvitation(row!), token });
    },
  );

  app.delete(
    '/invitations/:id',
    { preHandler: admin, schema: { params: z.object({ id: z.uuid() }) } },
    async (req, reply) => {
      await app.db.delete(invitations).where(eq(invitations.id, req.params.id));
      return reply.status(204).send();
    },
  );

  const valid = (token: string) =>
    and(eq(invitations.tokenHash, sha256Hex(token)), gt(invitations.expiresAt, new Date()));
  const gone = () =>
    new HttpError(
      404,
      ERROR_CODES.NOT_FOUND,
      'This invitation is no longer valid. Ask an admin for a new link.',
    );

  /** POST, so that the token never appears in a URL or a log. */
  app.post(
    '/auth/invitation',
    {
      config: rateLimit,
      schema: {
        body: invitationTokenSchema,
        response: { 200: invitationSchema.pick({ email: true, role: true }) },
      },
    },
    async (req) => {
      const [row] = await app.db.select().from(invitations).where(valid(req.body.token));
      if (!row) throw gone();
      return { email: row.email, role: row.role };
    },
  );

  app.post(
    '/auth/accept-invitation',
    {
      config: rateLimit,
      schema: { body: acceptInvitationSchema, response: { 201: meResponseSchema } },
    },
    async (req, reply) => {
      const passwordHash = await hashPassword(req.body.password);
      const user = await app.db.transaction(async (tx) => {
        // Deleting claims the invitation, so two requests cannot both use it.
        const [inv] = await tx.delete(invitations).where(valid(req.body.token)).returning();
        if (!inv) throw gone();
        const [row] = await tx
          .insert(users)
          .values({
            email: inv.email,
            displayName: req.body.displayName,
            passwordHash,
            role: inv.role,
          })
          .onConflictDoNothing()
          .returning();
        if (!row)
          throw new HttpError(
            409,
            ERROR_CODES.CONFLICT,
            'An account with this email already exists',
          );
        return row;
      });
      await setSessionCookie(app, req, reply, user.id);
      return reply.status(201).send({ user: toPublicUser(user) });
    },
  );
};
