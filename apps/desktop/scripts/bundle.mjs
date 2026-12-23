// Builds apps/desktop/build/app: the folder Electron runs in development and electron-builder
// packages. Workspace code is bundled with esbuild; npm dependencies stay external and are
// installed flat with npm (pnpm's symlinked node_modules do not package well).
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const root = resolve(desktop, '../..');
const out = join(desktop, 'build/app');
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' });

// 1. Build the workspace packages the server imports and the renderer (packages/ui/dist).
if (!process.env.SKIP_WORKSPACE_BUILD && !process.argv.includes('--skip-workspace-build')) {
  run(
    'pnpm turbo run build --filter=@treedb/ui... --filter=@treedb/drivers --output-logs=errors-only',
  );
}

mkdirSync(join(out, 'server'), { recursive: true });

// 2. Bundle: @treedb/* and relative imports are inlined, every npm package stays external.
const externalNpm = {
  name: 'external-npm',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('@treedb/') || args.path.startsWith('node:')) return undefined;
      if (args.kind === 'entry-point') return undefined;
      return { path: args.path, external: true };
    });
  },
};
const serverResult = await build({
  entryPoints: [join(root, 'packages/core/src/desktop-main.ts')],
  outfile: join(out, 'server/desktop-main.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: 'linked',
  metafile: true,
  plugins: [externalNpm],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});
// The shell's own npm dependencies (the updater) stay external and are installed with the rest.
// They are devDependencies of apps/desktop on purpose: electron-builder lists the production
// dependencies of the pnpm workspace package, and would then pack only these two instead of the
// staged node_modules.
const shellDeps = ['electron-updater', 'electron-log'];
for (const name of ['main', 'preload'])
  await build({
    entryPoints: [join(desktop, `src/${name}.ts`)],
    outfile: join(out, `${name}.cjs`),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron', ...shellDeps.flatMap((d) => [d, `${d}/*`])],
    logLevel: 'warning',
  });

// 3. Static assets: the built renderer and the app-DB migrations.
for (const [from, to] of [
  ['packages/ui/dist', 'web'],
  ['packages/core/drizzle', 'drizzle'],
]) {
  rmSync(join(out, to), { recursive: true, force: true });
  cpSync(join(root, from), join(out, to), { recursive: true });
}

// 3b. Brand images for the splash screen and About box.
mkdirSync(join(out, 'assets'), { recursive: true });
cpSync(join(desktop, 'resources/brand/treedb-mark.svg'), join(out, 'assets/treedb-mark.svg'));
cpSync(join(desktop, 'resources/icon.png'), join(out, 'assets/icon.png'));

// 4. package.json with the npm packages the bundle imports, pinned to the installed versions.
const pkgName = (spec) =>
  (spec.startsWith('@') ? spec.split('/').slice(0, 2) : spec.split('/').slice(0, 1)).join('/');
const imported = new Set();
for (const output of Object.values(serverResult.metafile.outputs))
  for (const imp of output.imports)
    if (imp.external && !imp.path.startsWith('node:')) imported.add(pkgName(imp.path));
for (const d of shellDeps) imported.add(d);
const owners = [
  'apps/desktop',
  'packages/core',
  'packages/drivers',
  'packages/sql-tools',
  'packages/shared',
];
const dependencies = {};
for (const name of [...imported].sort()) {
  let version;
  for (const owner of owners) {
    try {
      const req = createRequire(join(root, owner, 'package.json'));
      const pj = req.resolve(`${name}/package.json`);
      version = JSON.parse(readFileSync(pj, 'utf8')).version;
      break;
    } catch {
      // try the next workspace package (exports may hide package.json)
      try {
        const req = createRequire(join(root, owner, 'package.json'));
        let dir = dirname(req.resolve(name));
        while (
          !existsSync(join(dir, 'package.json')) ||
          JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== name
        )
          dir = dirname(dir);
        version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
        break;
      } catch {
        // not a dependency of this package
      }
    }
  }
  if (!version) throw new Error(`Cannot find the installed version of ${name}`);
  dependencies[name] = version;
}
const desktopPkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
const electronVersion = JSON.parse(
  readFileSync(
    createRequire(join(desktop, 'package.json')).resolve('electron/package.json'),
    'utf8',
  ),
).version;
const appPkg = {
  name: 'treedb',
  productName: 'TreeDB',
  version: desktopPkg.version,
  description: 'TreeDB: database administration and development tool',
  author: 'TreeDB',
  homepage: 'https://github.com/sekliheng/TreeDB',
  license: 'UNLICENSED',
  private: true,
  main: 'main.cjs',
  dependencies,
  devDependencies: { electron: electronVersion },
};
writeFileSync(join(out, 'package.json'), `${JSON.stringify(appPkg, null, 2)}\n`);

// 5. Install the dependencies flat (only when they changed).
const hash = createHash('sha256').update(JSON.stringify(dependencies)).digest('hex');
const stamp = join(out, 'node_modules/.deps-hash');
if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== hash) {
  run('npm install --omit=dev --no-package-lock --no-audit --no-fund --loglevel=error', out);
  writeFileSync(stamp, hash);
}
console.log(`desktop app staged in ${out} (${Object.keys(dependencies).length} npm dependencies)`);
