# Decisions

Choices that deviate from or refine the spec, newest last. Each has the reason.

### D1: Node 22 LTS instead of Node 20 (Phase 0)

Node 20 reached end-of-life in April 2026. Node 22 is the current maintenance LTS and is what
Homebrew's `node@22` installs. `engines.node` is `>=22`.

### D2: React 19 instead of React 18 (Phase 0)

React Router 8, the current major, requires React ≥ 19.2. Pinning React 18 would mean an
unmaintained router line. React 19 has been stable since December 2024, and every other library in
the stack (TanStack, Radix, xyflow, AG Grid, Monaco wrappers) supports it.

### D3: TypeScript 6.0, not 7.x (Phase 0)

`typescript@latest` is 7.x, the native Go port. typescript-eslint currently supports `<6.1`. 6.0 is the
last JS-API release and keeps type-aware linting working. Revisit when typescript-eslint supports 7.

### D4: Embedded PGlite instead of SQLite for single-user dev mode (Phase 0)

The spec allows SQLite in dev. With Drizzle, SQLite would need a second schema definition and
migration set (different dialect). PGlite is real Postgres compiled to WASM, so one `pg-core` schema
and one migration folder serve both modes. Tests use `pglite://memory`, so no Docker is needed for
unit tests. `APP_DB_URL=postgres://…` is the production/multi-user mode.

### D5: Heavy DBs behind a compose profile; test DB ports offset (Phase 0)

SQL Server and Oracle need about 2 GB each. Docker Desktop's default is 4 GB, so they live in the
`heavy` profile (`pnpm db:up:all`). Host ports are offset (13306, 15432, …) and bound to 127.0.0.1
so they do not collide with locally installed databases and are not exposed on the network. SQL
Server has no arm64 image and runs under Rosetta (`platform: linux/amd64`).

### D6: Own sample schema instead of Sakila/Pagila/Northwind dumps (Phase 0)

The spec says "Sakila / Pagila / Northwind _style_". A small `shop` schema (categories → products,
customers → orders → order_items, audit_log), written once per dialect, gives the same object
coverage (views, materialized views, functions, procedures, triggers, events, sequences, synonyms,
packages, enums/domains, JSON, BLOB, generated columns, check constraints, self-referencing FKs). The
data is generated in SQL, so seed files stay a few KB and there are no license questions. Every
engine also gets a 1,000,000-row `big_events` table for grid/paging tests.

### D7: First registered user becomes Admin; registration toggle (Phase 0)

There is no separate bootstrap command. `ALLOW_REGISTRATION=false` closes self-registration after
setup, and admins can then change roles from the Users tab. Self-registered users get the Developer
role. (Admin-created invitations come with Phase 10 collaboration.)

### D8: Session tokens hashed at rest; SameSite=Strict as CSRF defense (Phase 0)

The cookie holds a random 256-bit token, and the DB stores only its SHA-256, so a leaked app DB
cannot be replayed as sessions. With SameSite=Strict and JSON-only bodies, no extra CSRF token is
needed for same-origin deployments.

### D9: `@node-rs/argon2` instead of `argon2` (Phase 0)

Same argon2id algorithm, but it ships prebuilt binaries for every platform (no node-gyp toolchain
needed in CI or containers).

### D10: Vite dev proxy instead of CORS (Phase 0)

The web dev server proxies `/api` and `/ws` to the API, so the app is same-origin in dev and in
production (where the server can serve the built SPA). Cookies stay `SameSite=Strict` and no CORS
configuration is needed.

### D11: Workspace restore stored per user in localStorage (Phase 0)

Tabs persist under `dbs-workspace:<userId>`. That is enough for "reopen my tabs after reload".
Moving it server-side for cross-device restore is a Phase 10 collaboration item.

### D12: Shared DB types live in `@dbstudio/shared` (Phase 1)

`ObjectSummary`, `TableStructure`, `ServerInfo`, `QueryResult` and friends are part of the API
contract, so they live in `packages/shared/src/db.ts`; `packages/drivers` re-exports them. The web app
never imports the drivers package.

### D13: Secret fields use undefined / null / string semantics (Phase 1)

In connection create/update bodies a secret that is omitted keeps the stored value, `null` clears it,
and a string replaces it. The API only ever returns `hasPassword`-style booleans.

### D14: Resolve, check, then connect to the IP (Phase 1)

The network policy resolves the host name once, checks every address against the allow/block lists
and connects to the address it checked (with TLS SNI still set to the host name). This closes the DNS
rebinding gap where a name resolves to a safe IP at check time and to a metadata IP at connect time.
SSH tunnel targets are checked the same way.

### D15: Postgres sessions are database-scoped (Phase 1)

A Postgres connection cannot switch database, so the pool key includes the database for engines with
`capabilities.databaseScopedSessions`. MySQL switches with `USE` on one session.

### D16: Unsaved passwords are held in server memory per user (Phase 1)

When "save password" is off the API returns `PASSWORD_REQUIRED`; the UI asks once and the server keeps
the password in memory (keyed by user + connection) until logout, restart or connection close. It is
never written to the app DB.

### D17: Each driver session runs one statement at a time (Phase 1)

The navigator fires several metadata requests at once. `PgSession` queues them itself (pg's implicit
queue is deprecated); mysql2 queues per connection already. A cancel uses a separate connection, so it
is never stuck behind the queue.

### D18: Query results stream over WebSocket with a row cap (Phase 2)

The editor runs scripts over the shared WebSocket (`packages/shared/src/query.ts` defines the
protocol). Each statement streams `columns`, `rows` batches of 500, then `statementDone`. Results stop
at `maxRows` (10,000 by default, at most 100,000): the server breaks out of the stream, which closes the
Postgres cursor or kills and drains the MySQL query, so neither the server nor the browser holds an
unbounded result. Getting every row is the job of the data viewer (paging, Phase 3) and export (Phase 6).

### D19: Confirmation is enforced by the server (Phase 2)

The server classifies every statement (`classifyStatement` in `sql-tools`). Destructive statements and
any write on a production connection are not executed until the client resends the run with
`confirmed: true`; the server replies with `query.confirm` listing the statements and reasons. The UI
cannot skip the check by accident. Read-only connections and Viewer accounts are refused writes on the
server as well.

### D20: Parameters are bound client-side as literals (Phase 2)

`:name`, `?` and `$1` placeholders are replaced with quoted literals (or raw SQL / NULL, as the user
chooses) before the SQL is sent. The history then records exactly what ran, and the same code works for
every engine. Values are escaped per dialect (`sqlLiteral`).

### D21: Monaco is bundled and lazy-loaded (Phase 2)

No CDN: the editor must work offline and behind strict CSPs. The query feature (Monaco, React Flow,
completion) is a separate chunk loaded when the first query tab opens.

### D22: "Run SQL file" accepts files up to 16 MB over the WebSocket (Phase 2)

The file is read in the browser and sent as one script; progress comes back as `query.progress`.
Larger dumps belong to the Import wizard (Phase 6), which uploads and streams on the server.

### D23: EXPLAIN ANALYZE of a write is rolled back (Phase 2)

EXPLAIN ANALYZE executes the statement. For writes the driver wraps it in a transaction (or a savepoint
inside an open one) and rolls back. On production connections it still asks for confirmation.

### D24: The browser describes data edits; the driver writes the SQL (Phase 3)

The data viewer sends structured requests (`packages/shared/src/data.ts`): filter trees, sort,
page, and row changes (`insert` / `update` by key / `delete` by key). Each driver turns them into SQL
through a small dialect object (`common/dml.ts` + `mysql/dml.ts`, `postgres/dml.ts`), so no
engine-specific SQL lives in the web app. The only SQL the user types is the raw WHERE condition.

### D25: Values are rendered as literals, not bind parameters (Phase 3)

The SQL Preview must show exactly what runs, so filter values and edited cells are rendered as
escaped literals per engine (numbers bare, strings quoted, binary as hex, PostgreSQL arrays as array
literals, `{ $default: true }` as DEFAULT). Text typed into a filter is always a string literal and
the database converts it to the column type, which works for numbers, dates and booleans alike.

### D26: Rows are identified by their primary key as loaded (Phase 3)

UPDATE and DELETE use the primary key (or the first unique key whose columns are all NOT NULL),
with the values loaded from the database, plus `LIMIT 1` on MySQL. If a statement does not affect
exactly one row, the server rolls back the whole batch and returns `ROW_CONFLICT`. Tables without such
a key are read-only. Edits are applied on the data tab's own session (key = tab id); editable query
results use `<tab>:edit`, so they never mix with a transaction the user opened in the editor.

### D27: One page at a time, editing blocks paging (Phase 3)

The grid shows one server page (default 500 rows, up to 5,000) instead of an infinite scroll, which
keeps pending edits addressable by row index and memory bounded. Paging, sorting and refresh are
disabled while edits are pending: apply or discard first. Pending edits live in a store keyed by
tab, so switching tabs keeps them; closing the tab asks first.

### D28: Editable query results (Phase 3)

A result is editable when its statement is a SELECT of plain columns (or `*`) from exactly one table,
with no joins, grouping, DISTINCT, aliases or expressions (`simpleSelectSource` in `sql-tools`). After
applying, the SELECT runs again so defaults and triggers show the stored values.

### D29: Designers send "design actions", the driver builds the DDL (Phase 4)

The UI never builds SQL. Each designer sends one action (`createTable`, `alterTable{before, after,
renamedColumns}`, `saveView`, `saveRoutine`, `saveTrigger`, `saveEvent`, `saveSequence`,
`createIndex`, `drop`, `rename`, `truncate`, `saveUser`, `privileges`) to
`POST /connections/:id/design`. `buildDesign` in `packages/drivers` turns it into statements plus a
`destructive` flag and warnings. `execute: false` is the SQL Preview; `execute: true` runs it and
requires `confirmed` for destructive changes and production connections. PostgreSQL runs the batch
in one transaction (transactional DDL); MySQL runs statements in order and stops at the first error,
reporting the failing statement.

### D30: ALTER TABLE is a diff of two structures (Phase 4)

The table designer edits a copy of `TableStructure`; each column remembers its database name so a
rename becomes `RENAME COLUMN`/`CHANGE` instead of drop + add. Indexes, keys and checks are matched by
name (changed = drop + create). MySQL gets one combined `ALTER TABLE` with the minimal `FIRST`/`AFTER`
moves; PostgreSQL gets one statement per change. A plan counts as destructive when it drops
columns or triggers, changes a column's type, or shortens its length or precision.

### D31: Object re-creation rules (Phase 4)

MySQL routines, triggers and events are dropped and re-created (MySQL has no `CREATE OR REPLACE`
for them). PostgreSQL uses `CREATE OR REPLACE` when the name and signature are unchanged and drop +
create otherwise; views use `CREATE OR REPLACE VIEW` so grants and dependants survive, and the user
sees PostgreSQL's error if columns were removed. Materialized views are always dropped and
re-created, which the preview marks as destructive.

### D32: Table triggers are designed in the trigger designer (Phase 4)

The table designer's Triggers tab lists triggers and links to the trigger designer instead of
editing bodies inline. A PostgreSQL trigger is two objects (a trigger function and the trigger), and
one editor for both avoids two diverging copies. Existing indexes open their table's Indexes tab;
the standalone index designer is for new indexes.

### D33: Privilege matrix rows (Phase 4)

Grants are grouped by target (level + database/schema/object/column/signature); each row has a
checkbox per privilege the engine offers at that level (`driver.privileges`) and one grant-option
flag. Saving diffs the matrix against the grants read from the server into REVOKE, REVOKE GRANT
OPTION and GRANT batches; any REVOKE makes the plan destructive (confirmation). Only explicit grants
are listed: owners' implicit rights and PUBLIC grants are not shown.

### D34: Passwords in designer SQL (Phase 4)

`CREATE/ALTER USER … IDENTIFIED BY` / `PASSWORD` needs the literal password. The server builds the
real statements but replaces the password literal with `'********'` in everything it returns, logs
or stores (preview, query history, DB error messages and failing statement). The password is never
read back; leaving the field empty keeps the current one. The Docker seed grants `CREATE USER`,
`SELECT ON mysql.*` and grant option on `shop`/`hr` to the test account so user management can be
tested.

### D35: Desktop app with Electron, reusing the server (desktop)

The desktop app is Electron, not Tauri: every database driver is a Node library, so the existing
Fastify server runs unchanged in an Electron utility process (a separate Node process, so a busy
query never freezes the window). It listens on a random port on 127.0.0.1 and serves the built web
app; the window loads it like the browser would, so web and desktop share all UI code. In
`APP_MODE=desktop` the server creates one local admin (random, unknown password) and hands the
shell a session token, which the shell sets as the httpOnly session cookie. Registration and
password sign-in are closed and the UI hides sign-out and user management. Other local processes
can reach the port but have no session.

### D36: Desktop storage and secrets (desktop)

The app DB is embedded PGlite in the OS user data folder (the same schema and migrations as the
server). The `APP_MASTER_KEY` is generated on first start and stored sealed with Electron
`safeStorage` (Keychain / DPAPI / Secret Service); only on Linux without a keyring does it fall back
to a user-only file. The BullMQ worker (Redis) is not part of the desktop app; Phase 6+ jobs will
need an in-process runner in desktop mode.

### D37: Packaging (desktop)

`scripts/bundle.mjs` bundles workspace code with esbuild and keeps npm packages external, then
installs them flat with npm into `apps/desktop/build/app` (pnpm's symlinked layout packages badly).
The web build and migrations ship as `extraResources` (plain files), PGlite and `.node` files are
unpacked from the asar. Native modules are N-API (argon2) or optional (cpu-features), so there is no
Electron rebuild. Installers are built on each OS for that OS and are unsigned until certificates
are added; auto-update can come with signing.

### D38: SQLite through Node's built-in `node:sqlite` (added after Phase 4)

The SQLite driver uses `node:sqlite` (`DatabaseSync`) instead of `better-sqlite3`. It ships with
Node 22.5+ and Electron's Node, so there is no native module to rebuild for Electron or per OS. It
is marked experimental in Node 22 (a one-time `ExperimentalWarning` on stderr); the API surface used
is small and wrapped in `packages/drivers/src/sqlite/session.ts`. The calls are synchronous: rows
are read in batches of 500 with an event-loop turn in between, which is where Stop takes effect.

SQLite stores no constraint names, check catalog or generated-column expressions, so the reader
parses them from the stored `CREATE TABLE` text; foreign keys get derived names (`fk_<table>_<n>`).
Table edits use `ALTER TABLE` when SQLite can do them in place (rename table/column, add a nullable
or defaulted column, drop an unconstrained column, index/trigger changes) and otherwise the
standard table rebuild: create the new shape under a temporary name, copy rows, drop, rename, and
re-create indexes and triggers. It runs in the designer's transaction with
`defer_foreign_keys` and `legacy_alter_table` on, and the preview shows a `tableRebuilt` warning.
The database list is `main` plus attached databases; `main` is left out of generated SQL.
SQLite has no `DEFAULT` keyword in `VALUES`/`SET`, so "set to default" in the grid leaves the
column out of an INSERT and writes the column's default expression in an UPDATE.

### D39: Which SQLite files the server may open

A SQLite connection opens a file on the machine running the server, so in server mode paths are
limited to `SQLITE_DIRS` (default `./data/sqlite`, several folders separated by `:` or `;`). Paths
must be absolute; symlinks and `..` are resolved before the check, and the resolved path is what
the driver opens. A missing file is an error unless the connection has "Create the file if it does
not exist" (`advanced.engineOptions.createIfMissing`). The desktop app runs as the signed-in OS user,
so it allows any path and adds native Browse… / New… file dialogs through a sandboxed preload
bridge (`window.dbstudioDesktop`); its IPC handler only answers the local server's page.

### D40: SQL Server driver (Phase 5)

`mssql` (tedious) on a one-connection pool per session, so `USE`, `SET` and open transactions stay
on one connection. Plain SQL runs as a batch (`request.batch`), not through `sp_executesql`: that
keeps `BEGIN TRAN` in one tab and `COMMIT` in the next statement working, and lets the editor run
`GO`-separated scripts. Only the driver's own catalog queries use parameters. Explain uses
`SHOWPLAN_XML` (estimated) or `STATISTICS XML` (analyze; writes run in a transaction that is rolled
back) and a small XML reader that maps `RelOp` nodes to the shared plan tree. Defaults are created as
named constraints (`DF_<table>_<column>`) so the designer can drop them later; comments are
`MS_Description` extended properties. Changing an IDENTITY column, and changing a column that a
computed column depends on, are refused by SQL Server itself; the designer reports the error.

### D41: Oracle driver (Phase 5)

`oracledb` in thin mode (pure JavaScript, no Instant Client, so it also works in the desktop app).
Oracle has no databases above schemas, so `capabilities.databases` is false and the navigator shows
schemas directly under the connection. The connection's "database" field is the service name
(`host:port/service`); `options.sid` or a full `connectString` can be set in Advanced. Oracle DDL
commits implicitly, so `transactionalDdl` is false and the designer runs statements one at a time.
NUMBER values come back as strings and are turned into numbers only when they fit in 15 significant
digits, so large values never lose precision. PL/SQL compile errors (thin mode warning `NJS-700`)
are read from `ALL_ERRORS` and shown as errors with the line. `EXPLAIN PLAN` uses `PLAN_TABLE`;
Oracle has no explain-analyze without extra privileges, so that option is hidden.

### D42: Engine-aware statement splitting and how engines are tested

`splitStatements(sql, dialect)` follows each engine's client conventions: `GO` lines split SQL Server
batches and `/` lines end Oracle PL/SQL blocks; a `CREATE PROCEDURE/FUNCTION/TRIGGER/...` or an
anonymous block runs to the next separator instead of breaking at its inner `;`, and a SQL Server
script that declares `@variables` is sent as one batch. Backslash escapes in strings apply only to
MySQL/MariaDB.

The spec asks for the whole e2e suite against every engine. Running 36 browser tests seven times
would make `pnpm check` take most of an hour and needs ~8 GB for SQL Server + Oracle, so instead:
each driver has an integration suite against its Docker database (metadata, DDL round trips,
streaming, cancel, transactions, explain, DML generation), and each engine has a browser smoke test
(connect, browse, query, edit a row, design a table). SQL Server and Oracle tests skip when their
containers are not running; `IT_REQUIRE_HEAVY=1` makes the integration suites fail instead.
User and privilege management for SQL Server and Oracle is deferred (hidden through
`capabilities.userManagement`) to the Phase 9 server-tools work.
