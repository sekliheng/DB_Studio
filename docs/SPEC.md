# Build "DBStudio Web": a full-featured, web-based database management tool (Navicat-class)

> Original project brief, kept verbatim for reference. Deviations are recorded in `DECISIONS.md`.

You are building a production-quality, **web-based database administration and development tool** with the same feature coverage as Navicat Premium. It must run in the browser and be backed by a server that connects to the databases. Use an original name and branding (working name: **DBStudio Web**). Do not copy Navicat's name, logo, icons or UI assets. Match its _features_, not its trademarks.

This is a large project. **Work in the phases below, in order.** At the end of each phase: make it build, run the tests, run the app against the Docker test databases, fix what is broken, update `docs/PROGRESS.md`, and commit. Do not start a phase until the previous one works end to end. If something in this spec is ambiguous, pick the most sensible option, write the decision in `docs/DECISIONS.md`, and continue.

---

## 1. Tech stack (use these unless there is a strong reason not to; record any change in DECISIONS.md)

**Monorepo:** pnpm workspaces + Turborepo, TypeScript everywhere, strict mode.

```
apps/
  web/        React 18 + Vite + TypeScript (frontend)
  server/     Node.js 20 + Fastify + TypeScript (API + WebSocket)
  worker/     Background job runner (scheduled tasks, backups, transfers, sync)
packages/
  shared/     Shared types, zod schemas, API contracts
  drivers/    Database driver adapter layer (one adapter per DB engine)
  sql-tools/  SQL parsing, formatting, autocomplete metadata, diff engine
docker/       docker-compose with test databases
docs/
```

**Frontend**

- React 18, TypeScript, Vite, React Router
- State: Zustand (UI state) + TanStack Query (server state)
- UI: Tailwind CSS + shadcn/ui (Radix primitives), lucide-react icons
- Layout: resizable, dockable panels (`react-resizable-panels`), multi-tab workspace
- SQL editor: **Monaco Editor** with custom SQL language providers (completion, hover, diagnostics)
- Data grid: **AG Grid Community** or **TanStack Table + TanStack Virtual**, must handle 1M+ rows via virtualization and server-side paging
- Diagrams (ER model, visual query builder, visual explain): **React Flow (@xyflow/react)**
- Charts / dashboards: Apache ECharts
- Light & dark theme, full keyboard shortcut support

**Backend**

- Fastify + `@fastify/websocket`, zod validation on every endpoint
- App metadata DB: PostgreSQL (SQLite allowed for single-user dev mode) via Drizzle ORM
- Drivers:
  - MySQL / MariaDB: `mysql2`
  - PostgreSQL: `pg` + `pg-query-stream`
  - SQL Server: `mssql` (tedious)
  - Oracle: `oracledb` (thin mode)
  - SQLite: `better-sqlite3` (server-side files + uploaded files)
  - MongoDB: `mongodb`
  - Redis: `ioredis`
  - (Phase 10, optional) Snowflake, ClickHouse
- SSH tunnels: `ssh2`; SSL/TLS with CA/cert/key upload
- Jobs: BullMQ + Redis (worker app), cron expressions for schedules
- Auth: email+password (argon2), session cookies (httpOnly, SameSite=strict), optional OIDC
- Streaming of large results (cursor / stream based, never load everything into memory)

**Testing**

- Vitest (unit), Playwright (end-to-end), driver integration tests against Docker DBs
- `docker/docker-compose.yml` with MySQL 8, MariaDB, PostgreSQL 16, SQL Server 2022, Oracle Free (gvenzl/oracle-free), MongoDB 7, Redis 7, each seeded with a sample schema (e.g. Sakila / Pagila / Northwind style data)

---

## 2. Core architecture rules

1. **Driver adapter layer.** Define one `DatabaseDriver` interface in `packages/drivers` and implement it per engine. The UI and API must never contain engine-specific SQL; they call the adapter. Interface should cover at least:
   - `connect / disconnect / ping / getServerInfo`
   - `listDatabases / listSchemas / listObjects(type)` (tables, views, materialized views, functions, procedures, triggers, events, sequences, indexes, users, roles, packages, synonyms, collections, keys…)
   - `getTableStructure / getDDL(object)`
   - `query(sql, params, { stream, maxRows, timeout, signal })` returning columns + rows + affected rows + timing
   - `cancel(queryId)`
   - `explain(sql, { analyze })` returning a normalized plan tree
   - `beginTransaction / commit / rollback`
   - DDL generators: `buildCreateTable`, `buildAlterTable(diff)`, `buildDrop`, `buildCreateIndex`, etc.
   - `capabilities` object (supports schemas? events? sequences? transactions? explain analyze?) so the UI can hide unsupported features
2. **Connection sessions.** Each open connection lives in a server-side session pool, keyed by user + connection id, with idle timeout and keep-alive. Each query tab can request its own dedicated session (for transactions).
3. **WebSocket for queries.** Query execution, progress, streaming rows, cancellation and long jobs go over WebSocket. REST for CRUD on metadata.
4. **Credential security.** All saved passwords, SSH keys and SSL keys are encrypted at rest with AES-256-GCM, with the master key from env (`APP_MASTER_KEY`). Never return secrets to the frontend after saving. Never log them.
5. **Network safety.** Because the server connects to user-supplied hosts, add an admin setting for allowed/blocked host ranges (block cloud metadata IPs like 169.254.169.254 by default), and rate-limit connection attempts.
6. **Safety in the UI.** Connections can be marked as _Production_ (red color band, confirmation before any write/DDL, optional read-only mode). Destructive operations (DROP, TRUNCATE, DELETE without WHERE) always show a confirmation with the generated SQL.
7. **Every action that changes a database shows a "Preview SQL" step** before executing (just like Navicat's "SQL Preview" tab).

---

## 3. Full feature list (Navicat parity)

### 3.1 Connection management

- Create / edit / duplicate / delete connections for every supported engine
- General tab (host, port, user, password, default DB, save password toggle), Advanced (timeouts, encoding, keep-alive, init SQL), SSL tab, SSH tunnel tab (password or private key + passphrase), HTTP tunnel (optional, later)
- **Test Connection** button with clear error messages
- Connection groups/folders, color labels, search/filter, drag-and-drop ordering
- Import/export connections (encrypted JSON file)
- Connection URI paste & parse (e.g. `postgres://user@host:5432/db`)
- Show server version, uptime, charset in a connection info panel

### 3.2 Navigator / object browser (left tree)

- Lazy-loaded tree: Connection → Database → Schema → object type folders → objects
- Per engine object types: Tables, Views, Materialized Views, Functions, Procedures, Triggers, Events, Sequences, Indexes, Packages (Oracle), Synonyms, Users/Roles, Collections (Mongo), Keys by type (Redis)
- Context menus for everything: Open, Design, New, Duplicate, Rename, Truncate, Empty, Drop, Copy DDL, Dump SQL file, Export wizard, Import wizard, Refresh, Maintain (analyze/optimize/check/repair/vacuum/reindex where supported)
- Object list view in the main area (grid/list/detail modes) with row counts, size, engine, comment, created/updated
- Filter box, "Find in Database" (search object names and data across tables)
- Info pane on the right: DDL preview, object properties

### 3.3 Table designer

- Tabs: **Fields, Indexes, Foreign Keys, Uniques, Checks, Triggers, Options, Comment, SQL Preview**
- Field grid: name, type (engine-aware type list), length, decimals, not null, default, auto increment/identity, unsigned/zerofill (MySQL), charset/collation, comment, virtual/generated columns; reorder via drag
- Index editor (type, method, columns with order/length)
- FK editor with referenced table/columns pickers, ON UPDATE / ON DELETE
- Table options (engine, charset, collation, row format, partitioning, tablespace)
- Generate correct `CREATE` for new tables and minimal `ALTER` diffs for edits; show in SQL Preview before saving
- Same style designers for Views (SQL + visual builder), Functions/Procedures (parameter editor + body editor), Triggers, Events, Sequences, Indexes, Users

### 3.4 Data viewer / editor

- Grid view with virtual scrolling, server-side paging (configurable page size), total row count (on demand for huge tables)
- **Form view** (one record at a time) toggle
- Inline editing, add row, delete rows, duplicate row, set NULL / empty string / default
- Pending changes buffer: highlighted edited cells, **Apply / Discard** (transaction), generated SQL preview
- Filter builder (visual conditions with AND/OR groups) + raw WHERE input
- Sort by multiple columns, hide/show/reorder/pin columns, column width memory
- Foreign key lookup: pick a referenced value from a popup with search
- Cell editors: text, long text, date/time pickers, enum/set dropdown, boolean, JSON editor with formatting, BLOB/binary viewer (hex, image preview, download/upload file)
- Copy as: TSV, CSV, INSERT statements, UPDATE statements, JSON, Markdown
- Paste from clipboard/Excel into the grid
- Find & replace in the grid
- Row/cell detail side panel
- Read-only mode when no primary key (with warning) or connection is read-only

### 3.5 SQL editor (Query window)

- Multiple query tabs per connection, choose DB/schema per tab
- Monaco with syntax highlighting per dialect, **context-aware autocomplete** (keywords, databases, schemas, tables, columns with aliases, functions, snippets), hover info, bracket matching, multi-cursor, code folding
- Run all / run selected / run current statement (statement under cursor), run in a new tab
- Multiple result tabs (one per statement), messages tab with timings and affected rows, errors with line highlighting
- **Cancel / stop** running query
- Transaction mode: auto-commit toggle, Begin / Commit / Rollback buttons, indicator when a transaction is open
- **SQL formatter / beautifier** (per dialect) and minifier, comment/uncomment, uppercase keywords
- **Explain** and **Visual Explain** (plan tree diagram with cost/rows/time, highlight expensive nodes), Explain Analyze where supported
- Saved queries (organized in folders, per connection), query history (searchable, re-run), code snippets library (built-in + user)
- Parameterized queries: detect `:name` / `?` placeholders and prompt for values
- Edit results directly when the query is a single-table SELECT with a PK
- Export results (any format from §3.8)
- Run SQL file (upload a .sql file and execute with progress, stop-on-error option)

### 3.6 Visual query builder

- Drag tables from navigator onto a canvas, auto-draw joins from FKs, draw joins manually (inner/left/right/full)
- Pick columns, aliases, aggregates, GROUP BY, HAVING, WHERE conditions, ORDER BY, LIMIT
- Two-way sync with SQL text (at least builder → SQL; SQL → builder for simple SELECTs)

### 3.7 Data modeling (ER diagrams)

- **Reverse engineer**: generate an ER diagram from an existing database/schema
- Create models from scratch: entities, fields, PK/FK, relationships (1:1, 1:N, N:M), notes, layers/colors, auto-layout
- Logical and physical model views; choose target engine
- **Forward engineer**: generate DDL script or apply directly to a connection
- **Compare model ↔ database** and generate sync script
- Export diagram as PNG / SVG / PDF; save models as project files (stored in app DB)

### 3.8 Import / Export wizards

- **Import** from: CSV, TSV, TXT (delimited / fixed width), Excel (.xlsx), JSON, XML, SQL file, another table/connection
  - Steps: choose source → format options (delimiter, quote, encoding, header row, date formats) → target table (existing or new) → field mapping with type detection → import mode (append, update, append/update, delete, copy) → preview → run with progress and error log
- **Export** to: CSV, TSV, Excel, JSON, XML, SQL INSERT script, Markdown, HTML, PDF (optional)
  - Choose tables/query, columns, filters, format options; stream large exports to file; download link when done
- Saved wizard profiles that can be re-run or scheduled

### 3.9 Data Transfer (between connections)

- Copy tables (structure and/or data) from one connection/DB to another, including **cross-engine** (e.g. MySQL → PostgreSQL) with type mapping table that the user can edit
- Options: create tables, drop target first, include indexes/FKs/triggers, batch size, continue on error
- Progress per table, logs, run in background worker

### 3.10 Data Synchronization & Structure Synchronization

- **Structure sync**: compare two schemas (source vs target), show tree of differences (added/removed/changed tables, columns, indexes, FKs, views, routines, triggers) with side-by-side DDL diff; select items; generate and preview deployment script; execute or download
- **Data sync**: compare table data by primary key between two connections; show insert/update/delete counts and row-level diff; select what to apply; generate script or execute
- Save comparison profiles

### 3.11 Backup & Restore

- Logical backups per connection/database: choose objects, run in worker, compressed output stored on server (configurable storage dir or S3-compatible bucket)
- Backup list with size/date, restore with object selection, download backup
- Use native tools where available (mysqldump, pg_dump) with fallback to built-in SQL dump

### 3.12 Automation / Scheduler

- Create batch jobs composed of steps: run query/SQL file, backup, import/export profile, data transfer, data sync, structure sync, report
- Schedule with cron or a friendly picker; run now; enable/disable
- Job history with logs and status; email/webhook notification on success/failure

### 3.13 Data generation (test data)

- Pick tables, set rows count, per-column generators (names, emails, addresses, numbers, dates, lorem, regex, from list, FK-aware references, uniqueness), preview, then insert in batches

### 3.14 Charts & dashboards (BI)

- Create charts from a table or saved query: bar, line, area, pie, scatter, table, KPI card
- Dashboards with drag-and-drop layout, filters, auto-refresh, share within the app

### 3.15 Server monitoring & tools

- Process list / sessions (with kill), server variables (view/edit where allowed), status counters, live charts of connections/QPS
- User & privilege manager: create/edit users and roles, grant/revoke privileges on server/DB/table/column with a checkbox matrix, SQL preview
- Maintenance actions per engine (analyze, optimize, vacuum, reindex, check, repair)

### 3.16 NoSQL support

- **MongoDB**: collection browser, document viewer in Grid / Tree / JSON modes, edit documents, find query builder (filter/projection/sort), aggregation pipeline builder with stage preview, indexes manager, import/export JSON/CSV, schema analysis (field types frequency)
- **Redis**: key browser with pattern search (SCAN, never KEYS), viewers/editors per type (string, hash, list, set, zset, stream, JSON), TTL edit, CLI console, server info

### 3.17 Workspace & collaboration

- Multi-user app with roles: Admin, Developer, Viewer; per-connection sharing (who can see / use / edit)
- Shared projects: saved queries, models, dashboards, wizard profiles shared with a team
- Audit log of executed statements per user (optional per connection)
- Workspace restore: reopen the user's tabs/layout after reload

### 3.18 AI assistant (optional, final phase)

- Side panel: "explain this SQL", "optimize this query", "write SQL from natural language" using current schema as context, with a pluggable LLM provider setting (API key stored encrypted). Generated SQL is inserted into the editor, never auto-executed.

### 3.19 General UX

- Navicat-like layout: top toolbar (Connection, New Query, Table, View, Function, User, Other, Query, Backup, Automation, Model, Charts), left navigator, central tabbed workspace, right info pane, bottom status bar (connection, DB, row count, query time)
- Command palette (Ctrl/Cmd+K), configurable shortcuts (F5/Ctrl+Enter run, Ctrl+Shift+F format, Ctrl+S save, Ctrl+W close tab…)
- Light/dark theme, font size settings, grid density, date format, NULL display
- Responsive enough for laptop screens (desktop-first; mobile not required)
- i18n-ready (English first; keep all strings in translation files)

---

## 4. Implementation phases

**Phase 0 – Foundation**
Monorepo, lint/format (ESLint + Prettier), CI script, Docker test DBs with seed data, app DB schema + migrations, auth (register/login/logout, roles), app shell layout with resizable panels, theme, routing, `CLAUDE.md` describing conventions and how to run everything.

**Phase 1 – Connections & navigator**
Driver interface + MySQL and PostgreSQL adapters, connection CRUD with encryption, test connection, SSH tunnel, SSL, navigator tree with lazy loading, object list view, DDL viewer.

**Phase 2 – SQL editor**
Monaco integration, WebSocket query execution with streaming + cancel, multi-statement results, autocomplete from live metadata, formatter, history, saved queries, snippets, transaction controls, explain + visual explain.

**Phase 3 – Data viewer/editor**
Virtualized grid, paging, filter builder, sorting, inline editing with pending-change buffer + SQL preview, form view, FK lookup, cell editors (JSON, BLOB, dates), copy-as formats.

**Phase 4 – Designers**
Table designer with all tabs and ALTER diff generation; view, function/procedure, trigger, event, index, sequence designers; user & privilege manager.

**Phase 5 – More engines**
SQL Server, Oracle, SQLite, MariaDB adapters with full capability flags; run the whole e2e suite against each.

**Phase 6 – Import / Export / Transfer**
Wizards, streaming, type mapping, worker jobs, progress over WebSocket, saved profiles.

**Phase 7 – Sync & backup**
Structure sync (diff engine in `packages/sql-tools`), data sync, backup/restore.

**Phase 8 – Modeling & visual query builder**
ER diagrams (reverse/forward engineering, compare), visual query builder.

**Phase 9 – Automation, data generation, monitoring, charts**
Scheduler jobs, notifications, test data generator, server monitor, charts & dashboards.

**Phase 10 – NoSQL, collaboration, AI, polish**
MongoDB and Redis modules, sharing/permissions/audit log, AI assistant, command palette, shortcuts, performance pass, accessibility pass, docs.

---

## 5. Quality bar & definition of done (every phase)

- `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` all pass
- Driver integration tests run against the Docker DBs for every engine touched
- At least one Playwright e2e test per feature (happy path) and for destructive-action confirmations
- Grid stays smooth with 1,000,000-row tables (server-side paging + virtualization); memory on server stays bounded during exports (streaming)
- No secret ever appears in API responses, logs, or the browser
- All DB-changing actions show SQL preview first; production connections require confirmation
- User-facing errors are readable (DB error code + message + the failing statement)
- Update `docs/PROGRESS.md` (what's done, what's next, known issues) and commit with a clear message

## 6. How to work

1. Start by reading this whole file, then create `CLAUDE.md`, `docs/ARCHITECTURE.md` (with the driver interface and data flow), and `docs/PROGRESS.md` with every phase as a checklist.
2. Implement Phase 0. Show me how to run it (`docker compose up -d`, `pnpm dev`) before moving on.
3. Continue phase by phase. Keep files small and modular; prefer shared components (Grid, SqlEditor, Wizard, DiffViewer, DiagramCanvas, SqlPreviewDialog) reused across features.
4. When a feature is engine-specific and unsupported, hide it via `capabilities` rather than showing a broken button.
5. Ask me only when a decision is irreversible or blocks progress; otherwise decide, document, and continue.
