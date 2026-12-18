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

## Phase 2: SQL editor ✅

- [x] Monaco (bundled locally, lazy-loaded) with MySQL / PostgreSQL highlighting, folding, multi-cursor
- [x] WebSocket query protocol: run scripts statement by statement, stream rows in 500-row batches
      (cursor-based on Postgres, backpressured on MySQL), per-run row cap (10,000 default), cancel,
      one session per editor tab
- [x] Context-aware autocomplete from live metadata (tables after FROM/JOIN, alias.column, schema.table,
      columns in scope, functions, keywords, snippets) and table hover
- [x] Formatter (sql-formatter, per dialect), minifier, comment toggle, uppercase keywords
- [x] Run all / selection / current statement; result tab per statement; Messages with timings and
      affected rows; database errors with code, statement and an editor marker at the failing position
- [x] Transactions: auto-commit indicator, Begin / Commit / Rollback, state per tab; abandoned
      transactions rolled back when the tab closes or after a long idle
- [x] Safety: read-only connections and viewers cannot run writes; DROP / TRUNCATE / DELETE or UPDATE
      without WHERE, and any write on a production connection, need confirmation with the SQL shown
- [x] History (searchable, per user), saved queries in folders, snippets (built-in + user)
- [x] Parameter prompts for `:name`, `?`, `$1` placeholders (text, raw SQL or NULL)
- [x] Explain + visual explain (React Flow tree, expensive nodes highlighted, tree table, raw);
      Explain Analyze with writes rolled back
- [x] Run SQL file with progress and stop-on-error
- [x] Shared components: Grid (virtualized rows and columns), SqlEditor, SqlPreviewDialog
- [ ] Moved: editing results of single-table SELECTs → Phase 3 (needs the editing grid);
      exporting results → Phase 6 (export wizard)

## Phase 3: Data viewer/editor ✅

- [x] Data tab per table/view (double-click in the navigator, or "Open data"): server-side paging
      (100–5,000 rows per page, stable order by primary key), virtualized rows and columns, total
      count on demand. The 1,000,000-row `big_events` table pages in a few milliseconds.
- [x] Filter builder (AND/OR groups, 17 operators, per-condition enable) and raw WHERE (checked for
      `;` and unbalanced parentheses); multi-column sort (click / Shift+click headers)
- [x] Columns: hide, reorder, pin (sticky), widths remembered per table; layout saved with the tab
- [x] Inline editing with a pending-change buffer (edited / inserted / deleted highlights, undo),
      add / duplicate / delete rows, Set NULL / empty / DEFAULT; Apply shows the SQL preview and runs
      everything in one transaction; a stale row (0 rows matched) rolls the whole batch back
- [x] Deletes and production connections need confirmation (enforced by the server)
- [x] Form view and a row detail side panel; FK lookup dialog with search; cell editors for text,
      date, time, date-time picker, enum, boolean, JSON (validate / format), BLOB (hex view, image
      preview, download, upload)
- [x] Copy / Copy as TSV, CSV, JSON, Markdown, INSERT, UPDATE; paste from spreadsheets (adds rows
      as needed); find & replace in the loaded rows
- [x] Read-only with a reason banner: no primary key / NOT NULL unique key, read-only connection,
      Viewer role, views
- [x] Editing results of single-table SELECTs in the SQL editor (moved from Phase 2)
- [x] Closing a tab with unapplied edits asks first

## Phase 4: Designers ✅

- [x] Table designer (Fields, Indexes, FKs, Uniques, Checks, Triggers, Options, Comment, SQL Preview)
      with a live SQL Preview tab, field properties panel, engine-aware type list and ⌘S
- [x] CREATE + minimal ALTER diff generation per engine (`common/table-diff.ts`, `mysql/alter.ts`,
      `postgres/alter.ts`): column renames, MySQL FIRST/AFTER reordering, PostgreSQL TYPE…USING,
      identity, generated columns; destructive changes flagged
- [x] View, function/procedure, trigger, event (MySQL), index, sequence designers; definitions read
      back from the catalog (`getDefinition`)
- [x] User & privilege manager: account / role attributes, limits, role membership, privilege matrix
      (server, database, schema, table, column, routine, sequence levels) diffed into GRANT/REVOKE
- [x] `POST /connections/:id/design` (preview → execute; transactional on PostgreSQL), plus
      `/meta/definition` and `/meta/user`; new passwords are masked in previews, history and errors
- [x] Navigator: Design / New / Rename / Truncate / Drop (all via SQL Preview, destructive ones need
      the red Execute); object list gets Open / Design / New / Drop; toolbar Table, View, Function,
      User and Other open object lists
- [x] Tests: driver round-trips for every builder on MySQL, MariaDB and PostgreSQL; server route
      tests (preview, confirmation, password masking, grants); 4 Playwright tests

## Desktop app ✅ (added after Phase 4)

- [x] `apps/desktop`: Electron 45 shell; the server runs in a utility process on a random loopback
      port and serves the built web app (`STATIC_DIR`, SPA fallback)
- [x] Desktop mode (`APP_MODE=desktop`): local admin created on first start and signed in by the
      shell; registration, sign-in and sign-out hidden/closed; app DB is PGlite in the user data folder
- [x] Master key generated on first start and sealed with the OS keychain (Electron `safeStorage`)
- [x] Native menu, single instance, saved window bounds, external links open in the browser,
      navigation locked to the local server, permission requests denied
- [x] `scripts/bundle.mjs` (esbuild + flat npm install) and electron-builder config; app icon
- [x] Tests: server desktop-mode tests; Playwright Electron smoke tests (`e2e-desktop/`), also run
      against the packaged macOS app

## SQLite connections ✅ (added after the desktop app)

- [x] SQLite driver on `node:sqlite`: queries, batched streaming with Stop, EXPLAIN QUERY PLAN tree,
      transactions, read-only connections, `main` + attached databases (D38)
- [x] Catalog: tables, views, triggers, indexes; structure incl. checks, generated columns, partial
      and expression indexes, foreign keys; DDL; autocomplete columns
- [x] Designers: table create/alter (in-place `ALTER TABLE` or table rebuild with a warning; STRICT /
      WITHOUT ROWID options; no comment or index-method fields), views,
      triggers, indexes; data editing (grid, form, copy-as) with SQLite literals
- [x] Server file policy `SQLITE_DIRS`; "Create the file if it does not exist"; desktop Browse… /
      New… native dialogs (D39)
- [x] Tests: 20 driver tests (no Docker needed), policy tests, 4 Playwright tests, 1 desktop test

## Phase 5: More engines

- [x] SQL Server driver: metadata, DDL designers, streaming, cancel, transactions, SHOWPLAN explain (D40)
- [x] Oracle driver (thin mode): schemas-only navigator, PL/SQL designers, compile errors, EXPLAIN PLAN (D41)
- [x] SQLite driver (D38, D39); MariaDB runs on the MySQL driver with its own flavor checks
- [x] Engine-aware splitting: `GO` batches, Oracle `/` blocks, backslash escapes only for MySQL (D42)
- [x] Integration suites per engine + browser smoke tests for SQL Server, Oracle and SQLite (D42)
- Known issues: user/privilege management not yet available for SQL Server and Oracle; Oracle DDL
  is not transactional; SQL Server and Oracle tests need `pnpm db:up:all` (~8 GB for Docker)

## Phase 6: Import / Export / Transfer

- [x] Import wizard: CSV/TSV, fixed width, Excel, JSON/JSON Lines, XML, SQL scripts; encodings,
      header/first row, date order, decimal comma; type detection; new or existing table; field
      mapping; append/update/upsert/delete/copy; batches with per-row error log; SQL preview (D45)
- [x] Export wizard: tables (columns, WHERE) or a query result to CSV/TSV/Excel/JSON/JSON Lines/
      XML/SQL/Markdown/HTML, streamed to a file; several tables zipped or as sheets (D44)
- [x] Data transfer between connections and engines: editable type mapping, create/drop/empty
      target, indexes, foreign keys (parents first), identity counters, batches (D46)
- [x] Background jobs in the server with live WebSocket progress, Cancel, logs and downloads;
      Jobs tab; saved profiles that run again (D43); file store with expiry (D44)
- [x] Entry points: navigator menus (Export/Import Wizard, Dump SQL File, Data Transfer), toolbar
      Data menu, Export on query results, jobs count in the status bar; desktop Save dialog
- Known issues: import from "another table/connection" is the Data Transfer wizard; import
  profiles reuse the uploaded file until it expires (24 h); progress has no total row count
  (counting large tables first would be slow); scheduling profiles comes with Phase 9

## Phase 7: Sync & backup ✅

- [x] Structure sync: compare two databases/schemas of the same engine family (tables, views,
      materialized views, routines, triggers, events, sequences); differences tree with checkboxes;
      side-by-side DDL diff (shared `DiffViewer`); deployment script in dependency order with SQL
      preview, confirmation for drops and data-losing changes, execute as a job or download (D47)
- [x] Data sync by primary key between any two SQL connections: insert/update/delete counts per
      table, row-level diff of the first 100 differences, sync script download, apply in batches
      with per-statement error log; comparing never changes the target (D48)
- [x] Backup & restore: gzipped SQL scripts made by the driver (unqualified, foreign keys and
      sequence ownership after the tables), kept in the file store until deleted; Backups tab with
      restore, download and delete; restore of chosen objects into the same or another
      database/schema of the same engine, optional drop-first (D49)
- [x] Saved profiles for structure sync, data sync and backups (Jobs tab)
- [x] Fixes found on the way: SQLite trigger bodies were split at inner semicolons by the script
      splitter (query editor and imports too); MySQL routine scripts get `DELIMITER` wrapping
- [x] Tests: schema-compare and value-normalization unit tests; 17 integration tests (PostgreSQL,
      MySQL, SQLite, SQL Server, Oracle); 3 Playwright tests
- Known issues: no native `mysqldump`/`pg_dump` and no S3 storage yet (D49); structure sync needs
  the same engine family (use Data Transfer across engines); PostgreSQL views whose column list
  changes cannot be replaced in place (D29); SQL Server restores unqualified objects into the
  login's default schema; data sync needs a primary key on the source table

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

- Main web bundle is ~760 kB minified (235 kB gzip). Monaco and React Flow are a separate lazy chunk
  (4.7 MB, loaded when the first query tab opens). Monaco's full entry also emits TypeScript/CSS/HTML
  workers that the app never loads; trimming them is part of the Phase 10 performance pass.
- Monaco 0.58 uses the browser EditContext API: e2e tests type by clicking `.view-lines`, then
  `keyboard.insertText`. Editor shortcuts are handled on the query tab (capture phase) as well as in
  Monaco, because Ctrl/Cmd+Enter does not always reach Monaco's keybinding service.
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
- Data viewer: find & replace works on the loaded page only; deep pages of huge tables use OFFSET
  (fine to tens of millions of rows, slower beyond). Keyset paging can come with the Phase 10
  performance pass.
- MySQL string literals double backslashes, which assumes the server is not in
  `NO_BACKSLASH_ESCAPES` mode; PostgreSQL literals assume `standard_conforming_strings = on`
  (the default). Both are recorded in D25.
- The PostgreSQL driver does not yet apply `timeoutMs` (row count uses it on MySQL only).
- Desktop installers are unsigned: macOS Gatekeeper and Windows SmartScreen warn on first open
  (macOS: right-click › Open). Signing/notarization and auto-update need certificates (D37).
  Installers must be built on each target OS (native argon2 binaries are installed per platform).
- The desktop app does not run the BullMQ worker; background jobs (Phase 6+) need an in-process
  runner there (D36).
- SQLite: Stop takes effect between row batches, so one long step (a big sort before the first row)
  runs to completion. Node 22 prints a one-time `ExperimentalWarning` for `node:sqlite` (D38).
  SQLite has no users, routines, events or sequences; those buttons are hidden for it.
- Designers: PostgreSQL `CREATE OR REPLACE VIEW` cannot remove or reorder view columns; the database
  error explains it, and the user can drop and recreate (D31). Column order changes on PostgreSQL
  tables are ignored with a warning. Partitioning is shown read-only.
- The privilege matrix keeps one grant-option flag per target row; PostgreSQL grants with mixed
  options on the same object are shown with the option set (D33).
- MySQL user management needs `CREATE USER` and grant option on the target databases; the Docker
  seed now grants these to `dbstudio` (re-create the containers, or apply them by hand, see D34).
