import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('apps/desktop/package.json', () => {
  it('has no production dependencies', () => {
    // electron-builder packs the production dependencies of this pnpm workspace package. With any
    // listed, it packs only those instead of build/app/node_modules, and the installed app cannot
    // start its server. Runtime packages go in devDependencies; scripts/bundle.mjs ships them.
    const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});
