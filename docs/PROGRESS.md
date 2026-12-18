# Progress

Legend: [x] done · [ ] to do · [~] partial

## Phase 0: Foundation ✅

- [x] pnpm + Turborepo monorepo (`apps/web`, `apps/server`, `apps/worker`, `packages/shared|drivers|sql-tools`)
- [x] TypeScript strict everywhere (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`)
- [x] ESLint 10 flat config + typescript-eslint + react-hooks; Prettier; `pnpm ci` script
- [x] Docker test DBs with seed data: MySQL 8.4, MariaDB 11.4, PostgreSQL 16, MongoDB 7, Redis 7 (core);
      SQL Server 2022, Oracle 23ai Free (`heavy` profile). Every SQL engine has the `shop` schema plus 1M-row `big_events`.
      All seven verified seeded on 2026-12-18.
- [x] App infra containers: Postgres app DB (:15433), jobs Redis (:6380)
- [x] App DB schema (users, sessions, app_settings) with Drizzle; migrations applied at startup;
      works on Postgres and embedded PGlite
- [x] Auth: register / login / logout / me, argon2id, hashed session tokens in httpOnly SameSite=Strict
      cookies, login/register rate limit, first user = Admin, `ALLOW_REGISTRATION` toggle, JSON-only bodies
- [x] Roles admin/developer/viewer, `requireRole` guard, admin Users tab (change roles; no self-demotion)
- [x] `SecretBox` AES-256-GCM with AAD (ready for connection secrets); pino redaction of secrets
- [x] Authenticated WebSocket `/ws` (ping/pong) and live status indicator
- [x] `DatabaseDriver` interface + registry (`packages/drivers`); SQL statement splitter (`packages/sql-tools`)
- [x] Worker skeleton (BullMQ `system` queue)
- [x] App shell: toolbar, resizable/collapsible navigator and info pane (layout persisted), tabbed workspace
      with per-user restore, status bar, light/dark/system theme, font-size setting, i18n (en)
- [x] OpenAPI document at `/api/openapi.json`
- [x] Tests: 27 unit/integration (Vitest) + 5 Playwright e2e; full gate via `pnpm check`

## Phase 1: Connections & navigator

- [ ] MySQL adapter (`mysql2`) + PostgreSQL adapter (`pg`, `pg-query-stream`) implementing `DatabaseDriver`
- [ ] Driver integration tests against Docker DBs (MySQL, MariaDB-as-MySQL, Postgres)
- [ ] Connections table (encrypted secrets, groups, colors, production flag, read-only), CRUD API
- [ ] Test connection with readable errors; URI paste & parse; duplicate; import/export (encrypted JSON)
- [ ] Network policy (admin allow/block CIDRs, metadata IPs blocked by default) + connect rate limit
- [ ] Session pool (user × connection × session key), idle timeout, keep-alive
- [ ] SSH tunnel (password / key + passphrase); SSL (CA/cert/key upload)
- [ ] Connection dialog (General / Advanced / SSL / SSH tabs)
- [ ] Navigator tree, lazy loaded, filter, context menus (Open, Refresh, Copy DDL, …)
- [ ] Object list view (grid/list/detail) with row counts, size, comment
- [ ] Info pane: properties + DDL viewer; connection info (version, uptime, charset)
- [ ] E2E: create connection → browse tree → view DDL

## Phase 2: SQL editor

- [ ] Monaco integration with dialect highlighting
- [ ] WebSocket query protocol: execute, stream rows (backpressure), cancel, multi-statement results
- [ ] Autocomplete from live metadata (aliases, columns), hover
- [ ] Formatter / minifier, comment toggle, uppercase keywords
- [ ] Run all / selection / current statement; messages tab; error line highlighting
- [ ] Transactions (auto-commit toggle, begin/commit/rollback, indicator)
- [ ] History, saved queries (folders), snippets; parameter prompts
- [ ] Explain + visual explain (React Flow); explain analyze
- [ ] Run SQL file with progress

## Phase 3: Data viewer/editor

- [ ] Virtualized grid with server-side paging (1M rows smooth), on-demand total count
- [ ] Filter builder + raw WHERE; multi-column sort; column hide/reorder/pin/width memory
- [ ] Inline editing with pending-change buffer, SQL preview, apply in transaction
- [ ] Form view; FK lookup popup; cell editors (text, date, enum, bool, JSON, BLOB)
- [ ] Copy as TSV/CSV/INSERT/UPDATE/JSON/Markdown; paste from Excel; find & replace
- [ ] Read-only when no PK or connection is read-only

## Phase 4: Designers

- [ ] Table designer (Fields, Indexes, FKs, Uniques, Checks, Triggers, Options, Comment, SQL Preview)
- [ ] CREATE + minimal ALTER diff generation per engine
- [ ] View, function/procedure, trigger, event, index, sequence designers
- [ ] User & privilege manager

## Phase 5: More engines

- [ ] SQL Server, Oracle (thin), SQLite, MariaDB adapters with capability flags
- [ ] Full e2e suite against each engine

## Phase 6: Import / Export / Transfer

- [ ] Import wizard (CSV/TSV/TXT/XLSX/JSON/XML/SQL/table) with mapping, modes, preview, error log
- [ ] Export wizard (CSV/TSV/XLSX/JSON/XML/SQL/Markdown/HTML), streamed to file
- [ ] Data transfer incl. cross-engine type mapping; worker jobs; WS progress; saved profiles

## Phase 7: Sync & backup

- [ ] Structure sync (diff engine in `sql-tools`), side-by-side DDL diff, deployment script
- [ ] Data sync by PK with row-level diff
- [ ] Backup/restore (native tools with fallback), storage dir or S3

## Phase 8: Modeling & visual query builder

- [ ] ER diagrams: reverse/forward engineer, compare model ↔ DB, export PNG/SVG/PDF
- [ ] Visual query builder with two-way SQL sync

## Phase 9: Automation, data generation, monitoring, charts

- [ ] Scheduler (cron) batch jobs, history, email/webhook notifications
- [ ] Test data generator
- [ ] Server monitor (process list + kill, variables, status, live charts)
- [ ] Charts & dashboards (ECharts)

## Phase 10: NoSQL, collaboration, AI, polish

- [ ] MongoDB module; Redis module
- [ ] Per-connection sharing, shared projects, audit log, server-side workspace restore, invitations
- [ ] AI assistant (pluggable provider, encrypted key, never auto-executes)
- [ ] Command palette, configurable shortcuts
- [ ] Performance pass (code-splitting), accessibility pass, docs

## Known issues / notes

- Web bundle is 655 kB minified (205 kB gzip) in one chunk; code-splitting is planned for the Phase 10
  performance pass (Monaco and React Flow will be lazy-loaded when they arrive).
- Vite logs `ws proxy socket error: ECONNRESET` when a browser tab closes abruptly (seen in Playwright
  runs). Harmless dev-proxy noise.
- SQL Server runs under Rosetta on Apple Silicon (no arm64 image); first start takes about 1 minute.
- Running every database at once needs about 8 GB of Docker memory. With the default 4 GB, run the
  core set, or stop it before starting the `heavy` profile.
- Toolbar buttons for future phases are shown disabled with a "Coming in phase N" tooltip.
