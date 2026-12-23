# TreeDB: conventions for working in this repo

TreeDB is a desktop database administration tool (Electron, macOS and Windows) aiming at
Navicat-class feature coverage, built from an original design with no Navicat names, logos or
assets. The spec is in `docs/SPEC.md`, progress is in `docs/PROGRESS.md`, decisions are in
`docs/DECISIONS.md`, and the design is in `docs/ARCHITECTURE.md`. The former web version
(DBStudio Web) is archived at the tag `web-archive-final` (D66).

## Toolchain

- Node **22 LTS** (Homebrew `node@22` is keg-only: `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`)
- pnpm 12 (`packageManager` is pinned in the root `package.json`)
- Docker Desktop for the test databases only

## Run it

```bash
pnpm install
pnpm db:up                         # test DBs: MySQL, MariaDB, Postgres, Mongo, Redis, SSH
pnpm db:up:all                     # + SQL Server and Oracle (needs ~8 GB for Docker)
pnpm dev                           # build, stage apps/desktop/build/app, launch TreeDB
pnpm package                       # installers in apps/desktop/release (.dmg/.zip or .exe)
```

The Electron main process (`apps/desktop/src/main.ts`) runs the server from `packages/core`
(`src/desktop-main.ts`) in a utility process on a random 127.0.0.1 port, with embedded PGlite in
the user data folder, the master key sealed by the OS keychain, and one local admin signed in
automatically. The window loads `packages/ui` from that server. Installers are built per OS on that
OS; they are unsigned until signing certificates are configured.

Brand: **TreeDB**, red theme, config in `packages/shared/src/brand.ts`. Never hard-code the product
name or the brand color; use `brand` / `<Logo>` / `primary`. The only places the old name
DBStudio may appear are the migrations from it (data folder, keychain, `DBSTUDIO_*` env vars,
`@dbstudio:object` backup markers, `dbstudio-connections` exports) and the Docker test DB logins.

Releases: bump `apps/desktop/package.json`, add a `## vX.Y.Z` section to `CHANGELOG.md`, push a
`vX.Y.Z` tag; `.github/workflows/release-desktop.yml` builds the macOS and Windows installers and
publishes the release with the update files that the in-app updater reads (D68).

## Quality gates (all must pass before a phase is done)

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm test:e2e
# or: pnpm check   (SKIP_E2E=1 skips the Playwright run)
```

SQL Server and Oracle integration/e2e tests skip when their containers are down (`IT_REQUIRE_HEAVY=1`
makes the integration suites fail instead). With 4 GB for Docker, run them one at a time.

E2E tests (`e2e/`, fixtures in `e2e/app.ts`) launch the staged Electron app with Playwright, with a
temporary user data folder. `pnpm test:e2e` stages the app first.

## Layout

| Path                 | What                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| `apps/desktop`       | Electron shell: `src/main.ts`, preload, menu, updater; bundling in `scripts/` |
| `packages/ui`        | Renderer: React 19 + Vite + Tailwind v4. Features in `src/features/<name>/`   |
| `packages/core`      | Local Fastify 5 API + WebSocket. Routes in `src/routes/`, plugins in          |
|                      | `src/plugins/`; jobs and scheduler in `src/jobs/`, `src/sync/`,               |
|                      | `src/automation/`, `src/generate/` (D43, D47–D49, D53)                        |
| `packages/shared`    | zod schemas and types shared by UI, server and shell: the API contract        |
| `packages/drivers`   | `DatabaseDriver` interface + one adapter per engine                           |
| `packages/sql-tools` | SQL splitting, formatting, autocomplete metadata, diff engine                 |
| `docker/`            | docker-compose and seed scripts for every test DB                             |
| `e2e/`               | Playwright tests against the Electron app                                     |

## Rules

1. **No engine-specific SQL outside `packages/drivers`.** UI and API call the adapter. Features an
   engine lacks are hidden via `driver.capabilities`, never shown as broken buttons.
2. **Every endpoint validates with zod** schemas from `@treedb/shared` (body, params, response).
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

Uploaded files and exports live in `FILES_DIR` (in the app, a folder in the user data folder, D44).

SQLite needs no container: the app opens any file. Driver tests create their own temporary
databases.

## Test DB credentials (local only)

| Engine     | Host port | User / password          | DB / schema               |
| ---------- | --------- | ------------------------ | ------------------------- |
| MySQL 8.4  | 13306     | dbstudio / dbstudio_pw   | shop, hr                  |
| MariaDB 11 | 13307     | dbstudio / dbstudio_pw   | shop, hr                  |
| Postgres16 | 15432     | dbstudio / dbstudio_pw   | dbstudio: shop, reporting |
| SQL Server | 11433     | dbstudio / Dbstudio_pw1! | shop: dbo, sales          |
| Oracle 23  | 11521     | shop / shop_pw           | service FREEPDB1          |
| MongoDB 7  | 27018     | dbstudio / dbstudio_pw   | shop (authSource admin)   |
| Redis 7    | 16379     | (none)                   | db 0                      |
| SQLite     | (file)    | (none)                   | files in `SQLITE_DIRS`    |
