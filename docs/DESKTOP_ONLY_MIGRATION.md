# Make TreeDB desktop-only

TreeDB used to ship two products from this repo: the browser app **DBStudio Web** (a shared server
with accounts, teams and an admin area) and the **TreeDB** desktop app. From v2.1.0 the repo builds
only the desktop app, for macOS and Windows. The last state with the web app is the tag
[`web-archive-final`](https://github.com/sekliheng/TreeDB/tree/web-archive-final).

## 1. How the desktop app runs

- **Shell:** Electron 45, packaged with electron-builder 26 (`apps/desktop`).
- **UI:** the desktop app had no renderer of its own. It used the React app in `apps/web`, built
  with `VITE_BRAND=treedb` into `apps/web/dist-desktop` and served by the local server.
- **Database access:** case **(b)**. The shell starts the Fastify server from `apps/server`
  (`desktop-main.ts`) in an Electron utility process on a random `127.0.0.1` port. The database
  drivers (`packages/drivers`) run inside that process. The window loads the UI from that server
  and talks to it over HTTP and WebSocket, signed in with a session cookie that the shell sets.
- **No remote server:** nothing connects to a machine other than the user's own databases (and,
  when the user sets them up, their SMTP server and AI provider).

## 2. Dependency map (before)

| Folder               | Used by the desktop app? | How                                                                   |
| -------------------- | ------------------------ | --------------------------------------------------------------------- |
| `apps/desktop`       | yes                      | Electron main process, preload, menu, splash, data migration          |
| `apps/web`           | yes (UI)                 | Built by `apps/desktop/scripts/bundle.mjs` and served as the renderer |
| `apps/server`        | yes (core)               | `src/desktop-main.ts` bundled with esbuild into the utility process   |
| `apps/worker`        | **no**                   | Unused BullMQ skeleton; jobs already run inside the server (D43)      |
| `packages/shared`    | yes                      | zod API contract, brand config; imported by UI and server             |
| `packages/drivers`   | yes                      | Engine adapters, bundled into the server                              |
| `packages/sql-tools` | yes                      | SQL splitting, formatting, diff; used by UI and server                |
| `docker/`            | tests only               | Test databases for driver, integration and e2e tests                  |
| `e2e/`               | no                       | Playwright against the browser app (Vite + server)                    |
| `e2e-desktop/`       | yes                      | Playwright against the Electron app                                   |

## 3. Services the desktop app needs at runtime

| Service                      | Web version                    | Desktop app                                                   |
| ---------------------------- | ------------------------------ | ------------------------------------------------------------- |
| App metadata DB              | PostgreSQL (`appdb` container) | Embedded **PGlite** in the app data folder (already local)    |
| Jobs / scheduler             | In-process (BullMQ unused)     | In-process job queue and scheduler, persisted in the app DB   |
| Master key for saved secrets | `APP_MASTER_KEY` env var       | Random key sealed by the OS keychain (Electron `safeStorage`) |
| Redis for jobs               | `jobs-redis` container         | Not used; the server never imported BullMQ                    |

The desktop app already needed nothing else installed, so no service has to be replaced (step 5,
see D67).

## 4. KEEP / MOVE / DELETE

### KEEP

- `apps/desktop`: Electron shell, legacy DBStudio → TreeDB data migration, keychain migration.
- `packages/shared`, `packages/drivers`, `packages/sql-tools`.
- `docker/docker-compose.yml` test databases (MySQL, MariaDB, PostgreSQL, SQL Server, Oracle,
  MongoDB, Redis, SSH) and their seed scripts.
- Server features the desktop uses: connections, SSH tunnels, query runner, data editor, designers,
  import/export, data transfer, structure/data sync, backup/restore, models, data generator,
  automation (scheduler, SMTP notifications), charts, monitor, NoSQL, AI assistant, audit log,
  workspace state, the session-cookie guard on the loopback API (D35), and the app-DB migrations.
- `CHANGELOG.md`, `docs/DECISIONS.md`, git history.

### MOVE

| From          | To              | Why                                                                     |
| ------------- | --------------- | ----------------------------------------------------------------------- |
| `apps/web`    | `packages/ui`   | The desktop renderer (React screens, grid, Monaco, theme, stores, i18n) |
| `apps/server` | `packages/core` | The local server the desktop starts (API, jobs, scheduler, app DB)      |

### DELETE (web only)

- `apps/worker` (never used).
- Web hosting: the Vite dev server and its `/api` proxy, the web `index.html` brand switch, the
  web favicon, web-only docs, the `appdb` and `jobs-redis` containers, `.env.example`, the browser
  e2e runner (port 5174 web + port 4100 server).
- Brand switch: the `default` (DBStudio Web) brand, `VITE_BRAND`, the `brand-treedb` class,
  `brand-logo.none.ts`; TreeDB red becomes the only theme.
- Shared-server features:
  - login, registration and invitation pages; sign-out;
  - `/auth/register`, `/auth/login`, `/auth/logout`, `/invitations`, user management (`/users`);
  - projects and sharing (`/projects`, `/shares`) and their UI;
  - the network allow/block policy (`/admin/network-policy`) and its settings panel;
  - HTTP rate limiting (only the sign-in routes used it);
  - server mode (`APP_MODE=server`) and its env vars (`PORT`, `HOST`, `ALLOW_REGISTRATION`,
    `AUTH_RATE_LIMIT`, `COOKIE_SECURE`, `SQLITE_DIRS`, `JOBS_REDIS_URL`, `PUBLIC_URL`);
  - the PostgreSQL app-DB option (`postgres://` app DB URL).
- Web-only tests: the sharing/collaboration suites and the login/registration tests. Browser e2e
  suites for desktop features now run against the Electron app.
- Linux packaging (from v2.1.0, macOS and Windows only).

Kept on purpose: the `projects`, `connection_shares` and `users` tables and the role column stay in
the app DB schema so existing data still migrates; the server keeps its owner/role checks, which
pass for the one local admin.

## 5. Desktop feature checklist

Checked on macOS (arm64) on 2026-12-23, with no server, Redis or PostgreSQL app DB running. The
Playwright suite (`e2e/`, 19 files) ran against the staged app and against the packaged
`TreeDB.app` (`TREEDB_EXECUTABLE`; there the updater spec skips, because a packaged app reads only its
GitHub feed). The test databases ran in Docker; SQL Server and Oracle ran
one at a time.

- [x] Starts with only the desktop app installed; old data migrated (DBStudio → TreeDB):
      `migration.spec.ts`, `desktop.spec.ts`
- [x] Saved connections open; connects to MySQL, MariaDB, PostgreSQL, SQL Server, Oracle, SQLite,
      MongoDB, Redis: `phase1-connections`, `mssql`, `oracle`, `sqlite`, `phase10-nosql`
- [x] Navigator, SQL editor (run, cancel, explain): `phase2-sql-editor`
- [x] Result grid editing and paste; table data viewer: `phase3-data-editor`, `paste`
- [x] Table designer: `phase4-designers`
- [x] Import / export, data transfer: `phase6-import-export`
- [x] Structure / data sync, backup / restore: `phase7-sync-backup`
- [x] ER modeling, query builder, charts: `phase8-model-builder`, `phase9-automation-charts`
- [x] Scheduled jobs (automation), server monitor: `phase9-automation-charts`
- [x] Light / dark theme, TreeDB logo and red theme everywhere: `phase10-ux`,
      `phase10-accessibility`, screenshots from v2.0.0 in `docs/screenshots/rebrand-desktop/`
- [x] Check for updates (no update, update found, offline, download): `updates.spec.ts` (dev
      build), plus no update, update found and offline in the packaged app with a local feed.
      Installing on macOS needs a Developer ID signature (D68).
- [x] Installer for macOS builds (`.dmg` and `.zip`, arm64 and x64) and the packaged app starts
- [ ] Windows installer: built by the release workflow on `windows-latest`; not run on Windows

## 6. Result

|                            | Before (`web-archive-final`)                                         | After                                                    |
| -------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------- |
| Apps and packages          | `apps/web`, `apps/server`, `apps/worker`, `apps/desktop`, 3 packages | `apps/desktop`, 5 packages                               |
| Services needed at runtime | none for the desktop app (PostgreSQL + Redis for the web server)     | none                                                     |
| Platforms                  | web, macOS, Windows, Linux                                           | macOS, Windows                                           |
| Tracked files              | 684 files, 8.7 MB                                                    | 661 files, 8.5 MB (the updater and its tests were added) |
