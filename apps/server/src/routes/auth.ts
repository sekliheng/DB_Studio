import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyReply } from 'fastify';
import { count, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  authConfigResponseSchema,
  loginRequestSchema,
  meResponseSchema,
  registerRequestSchema,
} from '@dbstudio/shared';
import { users } from '../db/schema.js';
import { SESSION_COOKIE } from '../auth/sessions.js';
import { dummyHash, hashPassword, verifyPassword } from '../security/password.js';
import { HttpError } from '../errors.js';
import { requireAuth, toPublicUser } from '../plugins/auth.js';

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const authRateLimit = { rateLimit: { max: app.config.AUTH_RATE_LIMIT, timeWindow: '1 minute' } };
  const userCount = async () => (await app.db.select({ n: count() }).from(users))[0]?.n ?? 0;

  const setSessionCookie = async (
    reply: FastifyReply,
    userId: string,
    ua?: string,
    ip?: string,
  ) => {
    const { token, expiresAt } = await app.sessions.create(userId, { userAgent: ua, ip });
    void reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: app.config.COOKIE_SECURE,
      path: '/',
      expires: expiresAt,
    });
  };

  app.get('/auth/config', { schema: { response: { 200: authConfigResponseSchema } } }, async () => {
    const n = await userCount();
    if (app.config.APP_MODE === 'desktop')
      return { registrationOpen: false, needsSetup: false, desktop: true };
    return {
      registrationOpen: n === 0 || app.config.ALLOW_REGISTRATION,
      needsSetup: n === 0,
      desktop: false,
    };
  });

  app.post(
    '/auth/register',
    {
      config: authRateLimit,
      schema: { body: registerRequestSchema, response: { 201: meResponseSchema } },
    },
    async (req, reply) => {
      const n = await userCount();
      if (app.config.APP_MODE === 'desktop' || (n > 0 && !app.config.ALLOW_REGISTRATION)) {
        throw new HttpError(
          403,
          ERROR_CODES.REGISTRATION_CLOSED,
          'Registration is closed. Ask an admin for an account.',
        );
      }
      const existing = await app.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, req.body.email))
        .limit(1);
      if (existing.length)
        throw new HttpError(409, ERROR_CODES.CONFLICT, 'An account with this email already exists');

      const [user] = await app.db
        .insert(users)
        .values({
          email: req.body.email,
          displayName: req.body.displayName,
          passwordHash: await hashPassword(req.body.password),
          // The first account administers the installation.
          role: n === 0 ? 'admin' : 'developer',
        })
        .returning();
      await setSessionCookie(reply, user!.id, req.headers['user-agent'], req.ip);
      return reply.status(201).send({ user: toPublicUser(user!) });
    },
  );

  app.post(
    '/auth/login',
    {
      config: authRateLimit,
      schema: { body: loginRequestSchema, response: { 200: meResponseSchema } },
    },
    async (req, reply) => {
      const [user] = await app.db
        .select()
        .from(users)
        .where(eq(users.email, req.body.email))
        .limit(1);
      // Always run one argon2 verify so response time does not reveal whether the email exists.
      const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash()), req.body.password);
      if (!user || !ok)
        throw new HttpError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password');
      await setSessionCookie(reply, user.id, req.headers['user-agent'], req.ip);
      return { user: toPublicUser(user) };
    },
  );

  app.post('/auth/logout', { schema: { response: { 204: z.null() } } }, async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await app.sessions.destroy(token);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send(null);
  });

  app.get(
    '/auth/me',
    { preHandler: requireAuth, schema: { response: { 200: meResponseSchema } } },
    async (req) => ({
      user: toPublicUser(req.user!),
    }),
  );
};
