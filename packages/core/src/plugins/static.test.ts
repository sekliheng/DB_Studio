import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { staticWebApp } from './static.js';

it('caches hashed files for good, and index.html never without asking', async () => {
  const root = mkdtempSync(join(tmpdir(), 'treedb-static-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<p>app</p>');
  writeFileSync(join(root, 'assets', 'index-abc.js'), '1');
  const app = Fastify();
  await app.register(staticWebApp, { root });
  const cache = async (url: string) => (await app.inject(url)).headers['cache-control'];
  expect(await cache('/')).toBe('no-cache');
  expect(await cache('/assets/index-abc.js')).toContain('immutable');
  await app.close();
  rmSync(root, { recursive: true });
});
