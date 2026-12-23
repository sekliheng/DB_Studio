import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { ERROR_CODES, type ApiError } from '@dbstudio/shared';
import { driverErrorBody, HttpError } from '../errors.js';
import { DriverError } from '@dbstudio/drivers';

export const errorsPlugin = fp(async (app) => {
  app.setErrorHandler((err, req, reply) => {
    let status = 500;
    let body: ApiError;
    if (err instanceof HttpError) {
      status = err.statusCode;
      body = { error: { code: err.code, message: err.message, details: err.details } };
    } else if (err instanceof DriverError) {
      status = err.code === 'NOT_SUPPORTED' ? 400 : 422;
      body = { error: driverErrorBody(err) };
    } else if (hasZodFastifySchemaValidationErrors(err)) {
      status = 400;
      body = {
        error: {
          code: ERROR_CODES.VALIDATION,
          message: 'Request validation failed',
          details: err.validation.map((v) => ({
            path: v.instancePath,
            message: v.message,
          })),
        },
      };
    } else if ((err as { statusCode?: number }).statusCode === 429) {
      status = 429;
      body = {
        error: { code: ERROR_CODES.RATE_LIMITED, message: 'Too many requests, try again later' },
      };
    } else if (
      typeof (err as { statusCode?: number }).statusCode === 'number' &&
      (err as { statusCode: number }).statusCode < 500
    ) {
      status = (err as { statusCode: number }).statusCode;
      body = {
        error: {
          code: ERROR_CODES.VALIDATION,
          message: err instanceof Error ? err.message : 'Bad request',
        },
      };
    } else {
      req.log.error({ err }, 'unhandled error');
      body = { error: { code: ERROR_CODES.INTERNAL, message: 'Internal server error' } };
    }
    void reply.status(status).send(body);
  });

  app.setNotFoundHandler((req, reply) => {
    // With the web app served from STATIC_DIR, client-side routes fall back to index.html.
    const path = req.url.split('?')[0] ?? '/';
    if (
      app.config.STATIC_DIR &&
      req.method === 'GET' &&
      !path.startsWith('/api/') &&
      !path.startsWith('/ws')
    )
      return reply.type('text/html').sendFile('index.html');
    void reply.status(404).send({
      error: { code: ERROR_CODES.NOT_FOUND, message: `Route ${req.method} ${req.url} not found` },
    });
  });
});
