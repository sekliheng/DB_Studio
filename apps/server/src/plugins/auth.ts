import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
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
