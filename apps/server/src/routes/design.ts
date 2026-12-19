import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { buildDesign, DriverError } from '@dbstudio/drivers';
import {
  designRequestSchema,
  ERROR_CODES,
  hasRole,
  type DesignAction,
  type DesignResult,
} from '@dbstudio/shared';
import { queryHistory } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const userQuery = z.object({
  name: z.string().min(1).max(256),
  host: z.string().max(256).optional(),
  database: z.string().max(256).optional(),
});
const objectQuery = z.object({
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  type: z.enum([
    'view',
    'materializedView',
    'function',
    'procedure',
    'trigger',
    'event',
    'sequence',
  ]),
  name: z.string().min(1).max(256),
  parent: z.string().max(256).optional(),
  signature: z.string().max(2000).optional(),
});

const MASK = "'********'";

/** Replace a new password in statements shown to the user, logged, or returned in errors. */
function passwordMasker(action: DesignAction): (sql: string) => string {
  const pw = action.kind === 'saveUser' ? action.user.password : undefined;
  if (!pw) return (sql) => sql;
  const forms = [
    `'${pw.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`,
    `'${pw.replace(/'/g, "''")}'`,
    `"${pw}"`, // Oracle: IDENTIFIED BY "…"
  ];
  return (sql) => forms.reduce((s, f) => s.split(f).join(MASK), sql);
}

/**
 * Designers: build DDL from a design action (SQL Preview), then run it. Statements run in one
 * transaction where the engine has transactional DDL, otherwise in order, stopping at the
 * first error.
 */
export const designRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.post(
    '/connections/:id/design',
    { schema: { params: idParams, body: designRequestSchema } },
    async (req): Promise<DesignResult> => {
      const user = req.user!;
      const { action, database, execute, confirmed } = req.body;
      const conn = await app.connections.get(user.id, req.params.id);
      const mask = passwordMasker(action);
      return app.pool.run(
        user.id,
        req.params.id,
        { sessionKey: 'design', database },
        async (s, d) => {
          const plan = buildDesign(d, action, database);
          const shown = plan.statements.map(mask);
          if (!execute) return { ...plan, statements: shown };

          if (!hasRole(user.role, 'developer'))
            throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Viewers cannot change the database');
          if (conn.readOnly)
            throw new HttpError(403, ERROR_CODES.READ_ONLY, 'This connection is read-only.');
          if ((plan.destructive || conn.isProduction) && !confirmed)
            throw new HttpError(
              409,
              ERROR_CODES.CONFIRMATION_REQUIRED,
              conn.isProduction
                ? 'Changes on a production connection must be confirmed.'
                : 'This change drops objects or data and must be confirmed.',
            );
          if (s.inTransaction)
            throw new HttpError(409, ERROR_CODES.CONFLICT, 'A transaction is already open.');

          const started = performance.now();
          const transactional = d.capabilities.transactionalDdl;
          let executed = 0;
          let failure: unknown;
          if (transactional) await s.beginTransaction();
          try {
            for (const sql of plan.statements) {
              await s.query(sql);
              executed++;
            }
            if (transactional) await s.commit();
          } catch (err) {
            failure = err;
            if (transactional) await s.rollback().catch(() => undefined);
          }
          const durationMs = performance.now() - started;
          await app.db
            .insert(queryHistory)
            .values({
              userId: user.id,
              connectionId: conn.id,
              database: database ?? null,
              sql: shown
                .map((x) => `${x};`)
                .join('\n')
                .slice(0, 100_000),
              status: failure ? 'error' : 'ok',
              durationMs: Math.round(durationMs),
              rowCount: null,
              error: failure instanceof Error ? mask(failure.message).slice(0, 10_000) : null,
            })
            .catch((err: unknown) => req.log.warn({ err }, 'could not record history'));

          if (failure) {
            if (failure instanceof DriverError) {
              const statement = plan.statements[executed];
              throw new DriverError({
                message: mask(failure.message),
                code: failure.code,
                statement: statement ? mask(statement) : undefined,
                position: failure.position,
              });
            }
            throw failure;
          }
          return { ...plan, statements: shown, executed, durationMs };
        },
      );
    },
  );

  app.get(
    '/connections/:id/meta/definition',
    { schema: { params: idParams, querystring: objectQuery } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, { database: req.query.database }, async (s, d) => ({
        definition: await d.getDefinition(s, req.query),
      })),
  );

  app.get(
    '/connections/:id/meta/user',
    { schema: { params: idParams, querystring: userQuery } },
    async (req) =>
      app.pool.run(req.user!.id, req.params.id, { database: req.query.database }, async (s, d) => {
        const key = { name: req.query.name, host: req.query.host };
        const [account, grants] = await Promise.all([d.getUser(s, key), d.listPrivileges(s, key)]);
        return { user: { ...account, password: undefined }, grants, catalog: d.privileges };
      }),
  );
};
