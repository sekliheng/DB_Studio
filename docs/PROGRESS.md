# Progress

Legend: [x] done · [ ] to do · [~] partial

## Phase 0: Foundation ✅

- [x] pnpm + Turborepo monorepo (`apps/web`, `apps/server`, `apps/worker`, `packages/shared|drivers|sql-tools`)
- [x] TypeScript strict everywhere (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`)
- [x] ESLint 10 flat config + typescript-eslint + react-hooks; Prettier; `pnpm check` script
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

## Phase 1: Connections & navigator ✅

- [x] MySQL adapter (`mysql2`, also used for MariaDB with flavor-specific differences) and PostgreSQL
      adapter (`pg`): server info, databases/schemas/objects for every object type, table structure, DDL
- [x] Driver integration tests against Docker MySQL, MariaDB and Postgres (29 tests)
- [x] Connections table with AES-256-GCM secrets (AAD = connection id), groups, colors, drag-and-drop
      ordering, production flag, read-only; CRUD + duplicate API; secrets never returned (`has…` flags only)
- [x] Test connection with readable errors (DB code + message); URI paste & parse; import/export as a
      passphrase-encrypted file (scrypt + AES-GCM), secrets optional
- [x] Network policy (admin allow/block CIDRs; cloud metadata ranges blocked by default; DNS resolved
      once and the checked IP is what we connect to) + test-connection rate limit; admin Settings tab
- [x] Session pool keyed by user × connection × session key (× database for engines whose sessions
      are database-scoped), idle reaper, one automatic reconnect on lost connections; unsaved
      passwords held in memory only
- [x] SSH tunnel (password or key + passphrase) via `ssh2`; SSL modes disable/prefer/require/verify-ca/
      verify-full with CA/cert/key upload (SNI set when connecting by resolved IP)
- [x] Connection dialog (General / Advanced / SSL / SSH tabs), password prompt for unsaved passwords
- [x] Navigator tree, lazy loaded, filter, context menus (open/close, edit, duplicate, info, refresh,
      delete with confirmation, copy name, copy DDL, open object list)
- [x] Object list view (icons/list/details) with row counts, size, engine, comment, sortable columns
- [x] Info pane: object properties, columns, DDL viewer with copy; connection info (version, uptime,
      charset, collation, current user)
- [x] Tests: 47 unit, 35 integration (drivers + server incl. SSH tunnel and reconnect), 10 Playwright e2e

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
- Phase 1 leaves for later: streaming and explain in the drivers (Phase 2), `buildAlterTable` (Phase 4),
  zod response schemas for the metadata routes (they validate params and query only).
- SSH tunnels are opened per pooled session rather than shared per connection; fine at current scale.
- Viewers can browse connections shared with them later (Phase 10), but cannot create connections.
- Only connections are drag-and-drop reorderable; groups keep alphabetical order.
