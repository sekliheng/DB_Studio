import fp from 'fastify-plugin';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify';
import { ERROR_CODES, hasRole, type PublicUser, type Role } from '@dbstudio/shared';
import type { UserRow } from '../db/schema.js';
import { SESSION_COOKIE } from '../auth/sessions.js';
import { HttpError } from '../errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserRow | null;
  }
}

export function toPublicUser(u: UserRow): PublicUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt.toISOString(),
  };
}

export const authPlugin = fp(async (app) => {
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    req.user = token ? await app.sessions.resolve(token) : null;
  });
});

/** Sign the user in: a new session, its token in an HTTP-only cookie. */
export async function setSessionCookie(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
): Promise<void> {
  const { token, expiresAt } = await app.sessions.create(userId, {
    userAgent: req.headers['user-agent'],
    ip: req.ip,
  });
  void reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: app.config.COOKIE_SECURE,
    path: '/',
    expires: expiresAt,
  });
}

export const requireAuth: preHandlerAsyncHookHandler = async (
  req: FastifyRequest,
  _reply: FastifyReply,
) => {
  if (!req.user) throw new HttpError(401, ERROR_CODES.UNAUTHENTICATED, 'Please sign in');
};

export function requireRole(role: Role): preHandlerAsyncHookHandler {
  return async (req) => {
    if (!req.user) throw new HttpError(401, ERROR_CODES.UNAUTHENTICATED, 'Please sign in');
    if (!hasRole(req.user.role, role)) {
      throw new HttpError(403, ERROR_CODES.FORBIDDEN, `This action requires the ${role} role`);
    }
  };
}
