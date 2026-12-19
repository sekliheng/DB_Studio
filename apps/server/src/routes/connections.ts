import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ERROR_CODES,
  connectionGroupInputSchema,
  connectionGroupSchema,
  connectionInputSchema,
  connectionTestRequestSchema,
  connectionsListResponseSchema,
  exportConnectionsRequestSchema,
  importConnectionsRequestSchema,
  openConnectionRequestSchema,
  publicConnectionSchema,
  reorderRequestSchema,
  testConnectionResponseSchema,
  type ConnectionInputParsed,
  type Engine,
} from '@dbstudio/shared';
import { connectionGroups, connections } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth, requireRole } from '../plugins/auth.js';
import {
  assertSecretsStay,
  mergeSecrets,
  settingsFromInput,
  toDriverConfig,
  type ConnectionSecrets,
} from '../services/connections.js';
import { connectWithPolicy } from '../services/pool.js';
import { openWithPassphrase, sealWithPassphrase } from '../security/passphrase.js';

const idParams = z.object({ id: z.uuid() });
/** Connection attempts per user (spec: rate-limit connection attempts). */
const connectRateLimit = {
  rateLimit: {
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (req: FastifyRequest) => req.user?.id ?? req.ip,
  },
};

interface ExportPayload {
  groups: { name: string }[];
  connections: {
    input: Omit<ConnectionInputParsed, 'password' | 'groupId'> & { groupName?: string };
    secrets?: ConnectionSecrets;
  }[];
}

export const connectionRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = app.connections;
  const developer = requireRole('developer');
  app.addHook('preHandler', requireAuth);

  app.get(
    '/connections',
    { schema: { response: { 200: connectionsListResponseSchema } } },
    async (req) => {
      const [own, shared, groups] = await Promise.all([
        svc.list(req.user!.id),
        svc.listShared(req.user!.id),
        app.db
          .select()
          .from(connectionGroups)
          .where(eq(connectionGroups.ownerId, req.user!.id))
          .orderBy(asc(connectionGroups.sortOrder), asc(connectionGroups.name)),
      ]);
      return {
        connections: [...own, ...shared].map((r) => svc.toPublic(r)),
        groups: groups.map((g) => ({ id: g.id, name: g.name, sortOrder: g.sortOrder })),
      };
    },
  );

  app.get(
    '/connections/:id',
    { schema: { params: idParams, response: { 200: publicConnectionSchema } } },
    async (req) => svc.toPublic(await svc.get(req.user!.id, req.params.id)),
  );

  app.post(
    '/connections',
    {
      preHandler: developer,
      schema: { body: connectionInputSchema, response: { 201: publicConnectionSchema } },
    },
    async (req, reply) => {
      const row = await svc.create(req.user!.id, req.body);
      return reply.status(201).send(svc.toPublic(row));
    },
  );

  app.put(
    '/connections/:id',
    {
      preHandler: developer,
      schema: {
        params: idParams,
        body: connectionInputSchema,
        response: { 200: publicConnectionSchema },
      },
    },
    async (req) => {
      const row = await svc.update(req.user!.id, req.params.id, req.body);
      await app.pool.closeConnection(row.id);
      return svc.toPublic(row);
    },
  );

  app.delete(
    '/connections/:id',
    { preHandler: developer, schema: { params: idParams } },
    async (req, reply) => {
      await svc.remove(req.user!.id, req.params.id);
      await app.pool.closeConnection(req.params.id);
      return reply.status(204).send();
    },
  );

  app.post(
    '/connections/:id/duplicate',
    {
      preHandler: developer,
      schema: { params: idParams, response: { 201: publicConnectionSchema } },
    },
    async (req, reply) =>
      reply.status(201).send(svc.toPublic(await svc.duplicate(req.user!.id, req.params.id))),
  );

  app.put(
    '/connections/order',
    { preHandler: developer, schema: { body: reorderRequestSchema } },
    async (req, reply) => {
      const owner = req.user!.id;
      await app.db.transaction(async (tx) => {
        for (const c of req.body.connections) {
          await tx
            .update(connections)
            .set({ groupId: c.groupId, sortOrder: c.sortOrder })
            .where(and(eq(connections.id, c.id), eq(connections.ownerId, owner)));
        }
        for (const g of req.body.groups) {
          await tx
            .update(connectionGroups)
            .set({ sortOrder: g.sortOrder })
            .where(and(eq(connectionGroups.id, g.id), eq(connectionGroups.ownerId, owner)));
        }
      });
      return reply.status(204).send();
    },
  );

  /* ---------------- test / open / close ---------------- */

  app.post(
    '/connections/test',
    {
      preHandler: developer,
      config: connectRateLimit,
      schema: {
        body: connectionTestRequestSchema,
        response: { 200: testConnectionResponseSchema },
      },
    },
    async (req) => {
      const { id, ...input } = req.body;
      // Editing an existing connection: secrets the form left untouched come from storage.
      const current = id ? await svc.getEditable(req.user!.id, id) : undefined;
      const stored = current ? svc.decryptSecrets(current) : {};
      if (current) assertSecretsStay(current, stored, input);
      const secrets = mergeSecrets(stored, { ...input, savePassword: true });
      if (!input.savePassword && input.password) secrets.password = input.password;
      const config = toDriverConfig(input.engine, settingsFromInput(input), secrets, {
        readOnly: input.readOnly,
      });
      const started = performance.now();
      const opened = await connectWithPolicy(
        { network: app.network, sqliteFiles: app.sqliteFiles },
        config,
      );
      try {
        const info = await opened.driver.getServerInfo(opened.session);
        return {
          ok: true as const,
          serverVersion: info.version,
          durationMs: Math.round(performance.now() - started),
        };
      } finally {
        await opened.session.close().catch(() => undefined);
        await opened.tunnel?.close().catch(() => undefined);
      }
    },
  );

  app.post(
    '/connections/:id/open',
    { config: connectRateLimit, schema: { params: idParams, body: openConnectionRequestSchema } },
    async (req) => {
      const row = await svc.get(req.user!.id, req.params.id);
      if (req.body.password !== undefined)
        app.pool.rememberPassword(req.user!.id, row.id, req.body.password);
      return app.pool.run(req.user!.id, row.id, {}, async (session, driver) => ({
        server: await driver.getServerInfo(session),
        capabilities: driver.capabilities,
      }));
    },
  );

  app.post('/connections/:id/close', { schema: { params: idParams } }, async (req, reply) => {
    await svc.get(req.user!.id, req.params.id);
    await app.pool.closeConnection(req.params.id, req.user!.id);
    return reply.status(204).send();
  });

  /* ---------------- import / export ---------------- */

  app.post(
    '/connections/export',
    { preHandler: developer, schema: { body: exportConnectionsRequestSchema } },
    async (req, reply) => {
      const owner = req.user!.id;
      const rows = req.body.ids ? await svc.listByIds(owner, req.body.ids) : await svc.list(owner);
      const groups = await app.db
        .select()
        .from(connectionGroups)
        .where(eq(connectionGroups.ownerId, owner));
      const groupName = new Map(groups.map((g) => [g.id, g.name]));
      const payload: ExportPayload = {
        groups: groups.map((g) => ({ name: g.name })),
        connections: rows.map((r) => {
          const pub = svc.toPublic(r);
          return {
            input: {
              name: pub.name,
              engine: pub.engine,
              color: pub.color,
              host: pub.host,
              port: pub.port,
              username: pub.username,
              database: pub.database,
              filePath: pub.filePath,
              savePassword: pub.savePassword,
              isProduction: pub.isProduction,
              readOnly: pub.readOnly,
              advanced: pub.advanced,
              ssl: { mode: pub.ssl.mode },
              ssh: {
                enabled: pub.ssh.enabled,
                host: pub.ssh.host,
                port: pub.ssh.port,
                username: pub.ssh.username,
                authType: pub.ssh.authType,
              },
              groupName: r.groupId ? groupName.get(r.groupId) : undefined,
            },
            secrets: req.body.includeSecrets ? svc.decryptSecrets(r) : undefined,
          };
        }),
      };
      const file = await sealWithPassphrase(payload, req.body.passphrase);
      return reply
        .header('content-disposition', 'attachment; filename="dbstudio-connections.json"')
        .send(file);
    },
  );

  app.post(
    '/connections/import',
    { preHandler: developer, schema: { body: importConnectionsRequestSchema } },
    async (req) => {
      const owner = req.user!.id;
      let payload: ExportPayload;
      try {
        payload = await openWithPassphrase<ExportPayload>(req.body.file, req.body.passphrase);
      } catch {
        throw new HttpError(400, ERROR_CODES.VALIDATION, 'Wrong passphrase or damaged file');
      }
      const existing = await app.db
        .select()
        .from(connectionGroups)
        .where(eq(connectionGroups.ownerId, owner));
      const groupIds = new Map(existing.map((g) => [g.name, g.id]));
      for (const g of payload.groups) {
        if (!groupIds.has(g.name)) {
          const [row] = await app.db
            .insert(connectionGroups)
            .values({ ownerId: owner, name: g.name })
            .returning();
          groupIds.set(g.name, row!.id);
        }
      }
      let imported = 0;
      for (const c of payload.connections) {
        const { groupName, ...rest } = c.input;
        const input = connectionInputSchema.parse({
          ...rest,
          groupId: groupName ? groupIds.get(groupName) : null,
        });
        await svc.create(owner, input, c.secrets ?? {});
        imported++;
      }
      return { imported };
    },
  );

  /* ---------------- groups ---------------- */

  app.post(
    '/connection-groups',
    {
      preHandler: developer,
      schema: { body: connectionGroupInputSchema, response: { 201: connectionGroupSchema } },
    },
    async (req, reply) => {
      const [row] = await app.db
        .insert(connectionGroups)
        .values({ ownerId: req.user!.id, name: req.body.name })
        .returning();
      return reply.status(201).send({ id: row!.id, name: row!.name, sortOrder: row!.sortOrder });
    },
  );

  app.patch(
    '/connection-groups/:id',
    {
      preHandler: developer,
      schema: {
        params: idParams,
        body: connectionGroupInputSchema,
        response: { 200: connectionGroupSchema },
      },
    },
    async (req) => {
      const [row] = await app.db
        .update(connectionGroups)
        .set({ name: req.body.name })
        .where(
          and(eq(connectionGroups.id, req.params.id), eq(connectionGroups.ownerId, req.user!.id)),
        )
        .returning();
      if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Group not found');
      return { id: row.id, name: row.name, sortOrder: row.sortOrder };
    },
  );

  app.delete(
    '/connection-groups/:id',
    { preHandler: developer, schema: { params: idParams } },
    async (req, reply) => {
      // Connections in the group move to the top level (FK is ON DELETE SET NULL).
      await app.db
        .delete(connectionGroups)
        .where(
          and(eq(connectionGroups.id, req.params.id), eq(connectionGroups.ownerId, req.user!.id)),
        );
      return reply.status(204).send();
    },
  );
};

export type { Engine };
