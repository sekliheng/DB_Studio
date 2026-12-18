import fp from 'fastify-plugin';
import fastifyStatic from '@fastify/static';

/** Serves the built web app (desktop shell, single-process deployments). */
export const staticWebApp = fp<{ root: string }>(async (app, opts) => {
  await app.register(fastifyStatic, { root: opts.root, index: 'index.html' });
});
