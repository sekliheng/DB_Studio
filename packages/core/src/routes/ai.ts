import { Readable } from 'node:stream';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ENGINE_LABELS,
  ERROR_CODES,
  aiAskSchema,
  aiSettingsInputSchema,
  type AiEvent,
  type AiStatus,
  type Engine,
} from '@dbstudio/shared';
import { PROVIDERS } from '../ai/providers.js';
import { RULES, schemaText, taskText } from '../ai/prompt.js';
import { HttpError, toApiErrorBody } from '../errors.js';
import { requireAuth, requireRole } from '../plugins/auth.js';

const PLAN_CHARS = 20_000;

/** Optional assistant: explains, optimizes and writes SQL. It never runs anything itself. */
export const aiRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);
  const admin = requireRole('admin');

  app.get('/ai', async (): Promise<AiStatus> => {
    const s = await app.ai.get();
    return s ? { enabled: true, provider: s.provider, model: s.model } : { enabled: false };
  });

  app.get('/admin/ai', { preHandler: admin }, async () => ({ ai: await app.ai.get() }));

  app.put(
    '/admin/ai',
    { preHandler: admin, schema: { body: z.object({ ai: aiSettingsInputSchema.nullable() }) } },
    async (req) => {
      await app.ai.set(req.body.ai);
      return { ai: await app.ai.get() };
    },
  );

  /** Answers as newline-delimited JSON (`AiEvent`), so text shows while it is written. */
  app.post(
    '/ai/ask',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
          keyGenerator: (req: FastifyRequest) => req.user?.id ?? req.ip,
        },
      },
      schema: { body: aiAskSchema },
    },
    async (req, reply) => {
      const user = req.user!;
      const { task, connectionId, database, schema, sql, question, history } = req.body;
      if (!(task === 'explain' || task === 'optimize' ? sql : question).trim())
        throw new HttpError(400, ERROR_CODES.VALIDATION, 'There is nothing to ask about');
      const config = await app.ai.config();
      if (!config)
        throw new HttpError(
          400,
          ERROR_CODES.NOT_SUPPORTED,
          'The assistant is not set up (Settings › AI assistant)',
        );
      if (config.baseUrl)
        await app.network.resolveAllowed(new URL(config.baseUrl).hostname.replace(/^\[|\]$/g, ''));

      const conn = await app.connections.get(user.id, connectionId);
      // Names and types only: no rows ever leave the database for this.
      const found = await app.pool.run(user.id, connectionId, { database }, async (s, d) => {
        if (d.capabilities.kind !== 'sql')
          throw new HttpError(400, ERROR_CODES.NOT_SUPPORTED, 'The assistant writes SQL only');
        const tables = await d.listColumns(s, { database, schema });
        const info = await d.getServerInfo(s);
        let plan: string | undefined;
        if (task === 'optimize' && d.capabilities.explain) {
          if (database || schema) await s.setContext({ database, schema });
          // Not every statement can be explained; the question still makes sense without a plan.
          const result = await s.explain(sql).catch(() => undefined);
          plan = result?.raw.slice(0, PLAN_CHARS);
        }
        return { tables, version: info.version, plan };
      });
      const { text, partial } = schemaText(found.tables, `${question} ${sql}`);
      const context = [
        `Engine: ${ENGINE_LABELS[conn.engine as Engine]} (${found.version})`,
        (database || schema) && `Current: ${[database, schema].filter(Boolean).join('.')}`,
        `Schema, as table(column type, …):\n${text || '(no tables)'}`,
      ]
        .filter(Boolean)
        .join('\n');

      const abort = new AbortController();
      reply.raw.on('close', () => abort.abort());
      const line = (e: AiEvent) => `${JSON.stringify(e)}\n`;
      const answer = async function* () {
        try {
          const parts = PROVIDERS[config.provider](
            config,
            {
              rules: RULES,
              context,
              messages: [
                ...history,
                { role: 'user', text: taskText(task, sql, question, found.plan) },
              ],
            },
            abort.signal,
          );
          for (;;) {
            const next = await parts.next();
            if (!next.done) {
              yield line({ type: 'text', text: next.value });
              continue;
            }
            yield next.value === 'refused'
              ? line({ type: 'error', message: 'The AI model declined to answer this question.' })
              : line({
                  type: 'done',
                  truncated: next.value === 'truncated',
                  partialSchema: partial,
                });
            return;
          }
        } catch (err) {
          if (abort.signal.aborted) return;
          if (!(err instanceof HttpError)) req.log.warn({ err }, 'assistant request failed');
          yield line({ type: 'error', message: toApiErrorBody(err).message });
        }
      };
      return reply
        .header('content-type', 'application/x-ndjson; charset=utf-8')
        .header('cache-control', 'no-store')
        .header('x-accel-buffering', 'no')
        .send(Readable.from(answer()));
    },
  );
};
