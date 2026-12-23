# DBStudio Web: conventions for working in this repo

DBStudio Web is a browser-based database administration tool aiming at Navicat-class feature coverage,
built from an original design with no Navicat names, logos or assets. The full spec is in
`docs/SPEC.md`, progress is in `docs/PROGRESS.md` and decisions are in `docs/DECISIONS.md`.

## Toolchain

- Node **22 LTS** (Homebrew `node@22` is keg-only: `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`)
- pnpm 12 (`packageManager` is pinned in the root `package.json`)
- Docker Desktop for the test databases

## Run it

```bash
cp .env.example .env               # then set APP_MASTER_KEY (command is in the file)
pnpm install
pnpm db:up                         # core DBs: MySQL, MariaDB, Postgres, Mongo, Redis, app infra
pnpm db:up:all                     # + SQL Server and Oracle (needs ~8 GB for Docker)
pnpm dev                           # server :4000, web :5173 (proxies /api and /ws), worker
```

Open http://localhost:5173. The first account you register becomes the Admin.

### Desktop app: TreeDB (Electron)

```bash
pnpm desktop:start                 # build (VITE_BRAND=treedb), stage apps/desktop/build/app, launch
pnpm desktop:dist                  # installers in apps/desktop/release (.dmg/.zip, .exe, AppImage/.deb)
pnpm test:desktop                  # launch the staged app with Playwright (e2e-desktop/)
```

The desktop app runs the same server in an Electron utility process on a random 127.0.0.1 port
(`packages/core/src/desktop-main.ts`), with embedded PGlite in the user data folder, the master key
sealed by the OS keychain, and one local admin signed in automatically (`APP_MODE=desktop`).
Installers are built per OS on that OS; they are unsigned until signing certificates are configured.
The desktop app is branded **TreeDB** (red theme, own logo) while the web stays DBStudio Web: brand
config in `packages/shared/src/brand.ts`, switched on only by `VITE_BRAND=treedb` in the desktop
bundle (D64). Never hard-code a product name or the brand color; use `brand` / `<Logo>` / `primary`.
Releases: bump `apps/desktop/package.json`, add a `## vX.Y.Z` section to `CHANGELOG.md`, push a
`vX.Y.Z` tag; `.github/workflows/release-desktop.yml` builds every installer and publishes the release.

## Quality gates (all must pass before a phase is done)

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm test:e2e
# or: pnpm check   (SKIP_E2E=1 / SKIP_DESKTOP=1 to skip the browser / desktop Playwright runs)
```

SQL Server and Oracle integration/e2e tests skip when their containers are down (`IT_REQUIRE_HEAVY=1`
makes the integration suites fail instead). With 4 GB for Docker, run them one at a time.

E2E tests start their own server (PGlite in-memory app DB, port 4100) and web (port 5174).

## Layout

| Path                 | What                                                                               |
| -------------------- | ---------------------------------------------------------------------------------- |
| `packages/ui`        | React 19 + Vite + Tailwind v4. Features in `src/features/<name>/`                  |
| `packages/core`      | Fastify 5 API + WebSocket. Routes in `src/routes/`, plugins in `src/plugins/`      |
| `apps/worker`        | Reserved. All jobs and the scheduler run in the server: `packages/core/src/jobs/`, |
|                      | `src/sync/`, `src/automation/`, `src/generate/` (D43, D47–D49, D53)                |
| `apps/desktop`       | TreeDB Electron shell: `src/main.ts`, bundling in `scripts/bundle.mjs`             |
| `packages/shared`    | zod schemas and types shared by web and server: the API contract                   |
| `packages/drivers`   | `DatabaseDriver` interface + one adapter per engine                                |
| `packages/sql-tools` | SQL splitting, formatting, autocomplete metadata, diff engine                      |
| `docker/`            | docker-compose and seed scripts for every test DB                                  |
| `e2e/`               | Playwright tests                                                                   |

## Rules

1. **No engine-specific SQL outside `packages/drivers`.** UI and API call the adapter. Features an
   engine lacks are hidden via `driver.capabilities`, never shown as broken buttons.
2. **Every endpoint validates with zod** schemas from `@dbstudio/shared` (body, params, response).
   Errors use the shared `ApiError` shape; throw `HttpError` from handlers.
3. **Secrets**: encrypt with `app.secrets` (`SecretBox`, AES-256-GCM, AAD = owning record id). Never
   return them in responses and never log them (pino redaction is configured in `app.ts`).
4. **Every DB-changing action shows a SQL preview** before it executes. Production connections
   require confirmation. Destructive statements always confirm.
5. **Stream large results**; never load an unbounded result set into memory.
6. **UI strings live in `packages/ui/src/i18n/locales/en.json`**. No hard-coded user-facing text.
7. Keep files small. Reuse the shared components (Grid, SqlEditor, Wizard, DiffViewer,
   DiagramCanvas, SqlPreviewDialog) instead of one-off copies.
8. App DB changes: edit `packages/core/src/db/schema.ts`, then `pnpm --filter @treedb/core db:generate`.
   Migrations run automatically at server start.
9. Workspace packages build to `dist/`. Turbo builds dependencies first; run `pnpm build` once after
   a fresh clone before `pnpm typecheck` in a single app.
10. Keyboard shortcuts go through `useCommands` / `isCommand` in `packages/ui/src/lib/shortcuts.ts`, never
    a hard-coded key check. Keep `e2e/phase10-accessibility.spec.ts` passing.
11. Record any non-obvious choice in `docs/DECISIONS.md`; update `docs/PROGRESS.md` at the end of
    each phase and commit.

Uploaded files and exports live in `FILES_DIR` (default `packages/core/data/files`, D44).

SQLite needs no container: `pnpm dev` allows files under `packages/core/data/sqlite` (`SQLITE_DIRS`,
D39); the desktop app opens any file. Driver tests create their own temporary databases.

## Test DB credentials (local only)

| Engine     | Host port | User / password             | DB / schema               |
| ---------- | --------- | --------------------------- | ------------------------- |
| MySQL 8.4  | 13306     | dbstudio / dbstudio_pw      | shop, hr                  |
| MariaDB 11 | 13307     | dbstudio / dbstudio_pw      | shop, hr                  |
| Postgres16 | 15432     | dbstudio / dbstudio_pw      | dbstudio: shop, reporting |
| SQL Server | 11433     | dbstudio / Dbstudio_pw1!    | shop: dbo, sales          |
| Oracle 23  | 11521     | shop / shop_pw              | service FREEPDB1          |
| MongoDB 7  | 27018     | dbstudio / dbstudio_pw      | shop (authSource admin)   |
| Redis 7    | 16379     | (none)                      | db 0                      |
| SQLite     | (file)    | (none)                      | files in `SQLITE_DIRS`    |
| App DB     | 15433     | dbstudio_app / dbstudio_app | dbstudio_app              |
| Jobs Redis | 6380      | (none)                      |                           |
