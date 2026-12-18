import type { FastifyPluginAsync } from 'fastify';
import {
  clientMessageSchema,
  ERROR_CODES,
  hasRole,
  type JobSummary,
  type ServerMessage,
} from '@dbstudio/shared';
import { toApiErrorBody } from '../errors.js';

/**
 * WebSocket endpoint: ping/pong, query execution with streamed results, cancellation and
 * transaction control. Messages are defined in `@dbstudio/shared` (query.ts).
 */
export const wsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/ws', { websocket: true }, (socket, req) => {
    const user = req.user;
    if (!user) {
      socket.close(4401, 'Unauthenticated');
      return;
    }
    const send = (msg: ServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
    };
    const runs = new Set<string>();
    send({ type: 'hello', userId: user.id });

    // Background job progress for this user's jobs.
    const onJob = (ownerId: string, job: JobSummary) => {
      if (ownerId === user.id) send({ type: 'job.update', job });
    };
    app.jobs.on('update', onJob);

    socket.on('close', () => {
      app.jobs.off('update', onJob);
      app.runner.cancelAll(user.id, runs);
    });
    socket.on('message', (raw) => {
      let parsed;
      try {
        parsed = clientMessageSchema.safeParse(JSON.parse(String(raw)));
      } catch {
        parsed = undefined;
      }
      if (!parsed?.success) {
        send({ type: 'error', message: 'Invalid message' });
        return;
      }
      const msg = parsed.data;
      switch (msg.type) {
        case 'ping':
          send({ type: 'pong', id: msg.id, time: Date.now() });
          break;
        case 'query.run':
          runs.add(msg.runId);
          void app.runner
            // Viewers may query but never change anything.
            .run(user.id, msg, send, { forceReadOnly: !hasRole(user.role, 'developer') })
            .catch((err: unknown) => {
              req.log.error({ err }, 'query run failed');
              send({ type: 'query.error', runId: msg.runId, error: toApiErrorBody(err) });
            })
            .finally(() => runs.delete(msg.runId));
          break;
        case 'query.cancel':
          app.runner.cancel(user.id, msg.runId);
          break;
        case 'tx':
          void app.pool
            .run(
              user.id,
              msg.connectionId,
              { sessionKey: msg.sessionKey, database: msg.database },
              async (s) => {
                if (msg.action === 'begin') await s.beginTransaction();
                else if (msg.action === 'commit') await s.commit();
                else await s.rollback();
                return s.inTransaction;
              },
            )
            .then((inTransaction) =>
              send({ type: 'tx.result', requestId: msg.requestId, inTransaction }),
            )
            .catch((err: unknown) =>
              send({
                type: 'tx.result',
                requestId: msg.requestId,
                inTransaction: false,
                error: toApiErrorBody(err),
              }),
            );
          break;
        case 'session.close':
          void app.pool
            .closeSession(user.id, msg.connectionId, msg.sessionKey)
            .catch(() => undefined);
          break;
        default:
          send({ type: 'error', message: ERROR_CODES.VALIDATION });
      }
    });
  });
};
