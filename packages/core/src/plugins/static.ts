import fp from 'fastify-plugin';
import fastifyStatic from '@fastify/static';

/** Serves the built web app (desktop shell, single-process deployments). */
export const staticWebApp = fp<{ root: string }>(async (app, opts) => {
  await app.register(fastifyStatic, {
    root: opts.root,
    index: 'index.html',
    // Built files carry a content hash in their name; index.html points to the current ones.
    cacheControl: false,
    setHeaders: (res, path) => {
      const hashed = /[\\/]assets[\\/]/.test(path);
      res.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
});
