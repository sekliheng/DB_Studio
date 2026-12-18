import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

/**
 * WebSocket endpoint. Phase 0: authenticated channel with ping/pong. Phase 2 adds query
 * execution, row streaming and cancellation on this same channel.
 */
const clientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), id: z.string() }),
]);

export const wsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/ws', { websocket: true }, (socket, req) => {
    if (!req.user) {
      socket.close(4401, 'Unauthenticated');
      return;
    }
    socket.send(JSON.stringify({ type: 'hello', userId: req.user.id }));
    socket.on('message', (raw) => {
      let msg: z.infer<typeof clientMessage>;
      try {
        msg = clientMessage.parse(JSON.parse(String(raw)));
      } catch {
        socket.send(JSON.stringify({ type: 'error', message: 'Invalid message' }));
        return;
      }
      if (msg.type === 'ping')
        socket.send(JSON.stringify({ type: 'pong', id: msg.id, time: Date.now() }));
    });
  });
};
