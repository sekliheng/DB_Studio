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
User and privilege management for SQL Server and Oracle was deferred to Phase 9 (D56).

### D43: Import, export and transfer jobs run inside the server process (Phase 6)

Jobs need the connection pool, the decrypted connection secrets, SSH tunnels and the network policy,
all of which live in the server. Moving them to the BullMQ worker would mean a second copy of that
machinery with access to the master key, and the desktop app has no Redis. So `JobService`
(`apps/server/src/jobs/`) runs jobs in the server: a FIFO queue with `JOB_CONCURRENCY` (default 2)
slots, an `AbortController` per job for Cancel, progress pushed as `job.update` WebSocket messages
(throttled to 4/s) and the state, a log capped at 500 entries and the output file saved in the app
DB (`jobs`, `files`, `job_profiles`). Jobs still running when the server stops are marked
`interrupted` at the next start. Each running job opens its own pooled sessions (`job:<id>:<role>`),
closed when it ends. The worker app stays for the Phase 9 scheduler, which will call the server to
start jobs rather than run them itself.

### D44: File store and file formats

Uploads go to `PUT /api/files` as a raw `application/octet-stream` body streamed to disk (no
multipart, no buffering; 2 GB limit) under `FILES_DIR/<uuid>`; the name and owner are rows, so no
user text reaches the file system. Uploads expire after `UPLOAD_TTL_HOURS` (24), exports after
`EXPORT_TTL_HOURS` (168). Libraries: `csv-parse` (streaming), `exceljs` (streaming reader and
writer; sheet names are read from the workbook part with `yauzl`, because streaming readers only
see them when that part comes first in the zip), `stream-json` (arrays at a path, a single object
or JSON Lines), `saxes` (streaming XML), `iconv-lite` (encodings), `yazl` (zip). JSON and XML records
have no fixed columns: the field list is the keys seen in the first 200 records and later new keys
are skipped with a warning. Several tables exported to a one-table format (CSV, JSON, …) become one
file each in a zip; Excel gets one sheet per table (split at 1,048,575 rows) and SQL one script.
SQL exports are built by the source driver's own INSERT builder, so they run on the same engine.

### D45: Import semantics

Values from files are sent as text literals and the database converts them to the column type,
except NULLs, booleans (by the column's generic type) and `0x…` hex for binary columns; dates are
normalized to ISO using the chosen day/month order, and decimal commas are converted. Rows are
written in batches (`batchSize`, default 500) with one transaction per batch. With "continue on
errors" a failed batch is retried row by row so only bad rows are skipped; each is logged with the
row's values, and the job stops after `maxErrors`. Modes: append (multi-row INSERT), update and
delete (by key columns, default the primary key), upsert (UPDATE by key, then INSERT the rows it
did not find: portable across engines, unlike MERGE / ON CONFLICT), copy (DELETE every row, then
append). Copy and delete count as destructive and, like production targets, need confirmation.
After loading explicit values into identity/serial columns the driver moves the counter past them
(`buildAfterLoad`: PostgreSQL `setval`, Oracle `START WITH LIMIT VALUE`; MySQL, SQLite and SQL Server
do it themselves; SQL Server inserts use `IDENTITY_INSERT`). SQL script imports split the file as it
streams in (every statement but the last in the buffer is complete) and run each statement in
auto-commit mode; scripts always need confirmation because they can do anything.

### D46: Data transfer rules

Types map through engine-neutral kinds (`packages/drivers/src/common/type-map.ts`); the wizard shows
the default target type for each source type and sends only the user's overrides, which keep the
source column's size when the chosen type takes one. Same-engine copies keep engine details
(defaults, collations, table options, checks, index methods, generated columns, which are then not
copied as data). Cross-engine copies keep names, types, nullability, primary keys, plain indexes
and uniques, foreign keys, comments and only literal defaults; expression indexes, checks and
generated expressions are dropped with a warning. Auto-increment and serial columns become identity
columns (a serial's sequence does not exist on the target). Triggers are never copied. Tables are
created parents-first; foreign keys are added with ALTER TABLE after all data is loaded, except on
SQLite, which cannot add them later and gets them in CREATE TABLE. Each batch is one transaction;
"drop target" and "empty target" on existing tables are destructive and need confirmation.

### D47: Structure sync

Comparison is engine-neutral and lives in `packages/sql-tools/src/schema-compare.ts`: each side is a
snapshot of parsed structures (`TableStructure`) and definitions (`ObjectDefinition`) read through
the driver, normalized so that location (schema/database keys, `schema.` prefixes in SQL text, a
foreign key's own-schema reference), whitespace, a sequence's current value, MySQL's AUTO_INCREMENT
counter and constraint order do not count. Objects are matched by type and name (routines with their
argument types). Objects whose definition cannot be read are compared by DDL text. Only engines of
the same family sync (MySQL and MariaDB count as one); the deployment script is generated by the
target driver's existing designers (`buildCreateTable`, `buildAlterTable`, `buildCreateView`…), so
the SQL matches what the designers produce. Order: sequences (without `OWNED BY`), new tables (no
foreign keys, except SQLite), altered tables, foreign keys of new tables, sequence ownership,
views/routines/triggers/events (created or replaced), then drops: dependents first, tables children
first. Drops and data-losing alters (`isDestructiveDelta`) need confirmation. DDL is not read
during the compare (Oracle's DBMS_METADATA takes ~0.75 s per object); the diff view fetches one
object's DDL when selected and formats one-line DDL (SQLite) so the diff can point at a clause.

### D48: Data sync

Rows are matched by the source table's primary key (tables without one are skipped). The source is
streamed in key order and each chunk (≤500 keys, ≤100 for composite keys) is looked up on the target
with an `IN`/`OR` filter; a second pass streams the target's keys and looks them up on the source to
find deletes. This keeps memory bounded and works when the two engines sort text differently,
unlike a merge join. Values compare after normalization (numbers without insignificant zeros,
booleans as 1/0, timestamps without `T`/`Z`/trailing zeros, JSON with sorted keys). Inserts,
updates and deletes are generated by the target driver (`buildInsertRows`, `buildRowChanges`), so
identity inserts and counters follow D45. Comparing runs as a job that only writes the sync script
and stores counts plus the first 100 differences per table in the job's `result`; applying is a
second job (compares again, then runs each batch in a transaction on its own session, parents first
for inserts and children first for deletes, which are applied after the target scan). Applying with
deletes, or to a production connection, needs confirmation. Viewers may compare but not apply.

### D49: Backups are driver-made SQL scripts

Backups are gzipped SQL scripts written by the connection's own driver rather than `mysqldump` /
`pg_dump`: those tools are not installed with the app (the desktop build must work without them),
they cannot produce the other four engines, and a driver-made script can be restored object by
object. Statements are unqualified (restore runs them after `setContext` on the target
database/schema, so a backup restores into another schema); each part starts with a
`-- @dbstudio:object {"type","name","part"}` comment and the header holds a
`-- @dbstudio:backup {…}` line. Terminators follow each engine's client (`;`, MySQL `DELIMITER` for
stored code, `GO`, Oracle `/`; `scriptStatement` in sql-tools), so the file also runs in native
tools. Restore streams the file, runs the chosen sections (data parts in 1 MB pieces, every
statement but the last complete one), optionally `DROP … IF EXISTS` first (destructive, confirmed).
Backup files live in the file store (`FILES_DIR`, origin `backup`, no expiry) with a `backups` row
listing the objects and row counts; deleting the backup deletes the file. Native tools and
S3-compatible storage are left for later: they need binaries and credentials management that the
built-in format does not.

### D50: A data model is one JSON document converted to `TableStructure`

A model is saved as a single `ModelDocument` (entities with columns and indexes, relationships,
notes, layers, target engine and schema) in a `models` row, validated by zod and replaced as a
whole on save; the designer keeps it as one draft value. Entities convert to and from the drivers'
`TableStructure` in `sql-tools/model.ts`, so forward engineering, comparing and syncing reuse the
table designer's DDL generators and the structure-sync engine instead of a second DDL path. Details
the model does not edit (collation, unsigned, identity kind, index order and method, table options,
checks, foreign keys to other schemas) ride in a `native` record on each element, so reverse →
forward engineering round-trips. Relationships point from child to parent and own the foreign key
column pairs; N:M relationships have no columns and become a junction table (both primary keys,
cascading deletes) when forward engineered. A model holds tables only.

### D51: Model sync fills in what the model leaves unspecified

Comparing a model with a database runs the structure-sync plan with the model's tables as the
source (`buildPlan`, shared with structure sync). Before comparing, each model table takes from
the database table what the model does not say: charset/collation, table options, constraint and
key names, index method and column order, MySQL's automatic foreign key indexes, and the engine's
spelling of an equal numeric default (`0` vs `0.00`). On MySQL, unique constraints count as unique
indexes. Without this every hand-made or converted model would show as different from the database
it was just applied to. A model is compared only with a connection of its engine family; changing
the model's engine maps column types with Data Transfer's type map (D46) and drops engine-specific
defaults, options and index methods, adding a 255-character prefix to MySQL TEXT index columns.

### D52: The query builder is a structured query rendered by the driver

The builder edits a `BuilderQuery` (tables with aliases and positions, joins as column pairs,
columns, conditions as `left op right` with AND/OR, GROUP BY, HAVING, ORDER BY, limit) stored in
the query tab's state. The connection's driver renders it (`buildQuery`: quoting, `TOP` on SQL
Server, `FETCH FIRST` on Oracle, `LIMIT` elsewhere; FULL JOIN hidden via `capabilities.fullJoin`
on MySQL/MariaDB), and every change replaces the editor text as one undoable edit. Conditions'
right-hand sides and free expressions are SQL as typed. SQL → builder (`parseSimpleSelect` in
sql-tools) accepts only what the builder can show — one FROM list with equality joins, `left op
right` conditions, aggregates over columns, GROUP BY, ORDER BY, LIMIT/TOP/FETCH FIRST — and
refuses the rest (subqueries in FROM, UNION, CTEs, BETWEEN, OFFSET) instead of guessing.

### D53: Automations run in the server, not the BullMQ worker

The scheduler is a timer in the API server (`SCHEDULER_TICK_MS`, 0 turns it off) and each run is an
ordinary job of kind `automation`. This reuses the job service, its history and live progress, and
works in the desktop app, which has no Redis. Due rows are claimed by compare-and-set on
`next_run_at`, so two servers on one app database do not start the same run twice. A run missed while
the server was down starts once at the next tick, not once per missed time. Nobody is there to
confirm a scheduled run, so destructive or production steps are confirmed when the automation is
saved; a risky step that was never confirmed fails instead of running. A failed notification is
recorded on the automation and does not fail the run.

### D54: The data generator plans from metadata and can be repeated

The plan orders tables so that referenced tables are filled first and suggests a generator per column
from its name, type and foreign keys. Unique columns load the values already in the table, so a
second run with the same seed does not collide. References to tables filled in the same run show as
`‹table.column›` in the sample because those rows do not exist yet.

### D55: Server monitor is an optional part of the driver

`DatabaseDriver.monitor` lists processes, variables and counters and builds the statements that end a
session or change a variable; capabilities say which parts exist. Kills and variable changes go
through SQL preview. Rates are computed in the browser from counter differences between samples.

### D56: SQL Server logins and Oracle users

Drivers declare the account fields they have (`capabilities.userFields`), and the user designer shows
those instead of testing for engine names. On SQL Server the designer edits a login plus its user and
roles in each database. Statements for another database run through `[db].sys.sp_executesql`, so the
session never changes database. Oracle cannot revoke one column's privilege or only a grant option,
so the driver revokes the privilege on the object and grants again what is left. Password masking in
previews, history and errors also covers Oracle's double-quoted passwords.

### D57: Charts are one read-only SELECT

A chart stores one SELECT, checked with the shared statement classifier, so charts and dashboards
can never change data. Data is capped at 10,000 rows and 60 seconds; a truncated chart says so.
Dashboard filters fill `:name` parameters as literals rendered by the driver; an empty filter is NULL,
so a query opts in with `:region IS NULL OR region = :region`. Series colours come in a fixed order
checked for colour-blind separation in light and dark themes, and every chart can be read as a table.

### D58: MongoDB and Redis are their own modules behind the driver interface

`capabilities.kind` sends document and key-value engines to their own tabs. The drivers offer
`driver.mongo` and `driver.redis` operations beside the shared session and pool machinery; the SQL
generators throw "not supported". Documents travel as Extended JSON and are shown in shell syntax,
keeping what JSON would lose (int/long/double, decimals, ObjectId). Every change is previewed as the
shell command or Redis commands that will run, follows the same rules as SQL (role, read-only,
production, destructive) and is refused when the document or entry changed since it was read. The
Redis console runs one command at a time on the shared session, so commands that would take over the
connection (SUBSCRIBE, MONITOR, MULTI…) are refused.

### D59: Sharing gives a level on a connection, never its secrets

A connection is shared with a user or a project at one level: view (read only), use, or edit. Secrets
are never sent to anyone. Someone else who changes the host, port or tunnel of a shared connection
must enter the secrets again, and a copy of a shared connection has none; otherwise editing would be
a way to send a stored password to another server. Projects hold saved queries, models, charts,
dashboards and wizard profiles. Wizard profiles can be edited only by their owner, because the
owner's schedules run them without asking again. Leaving or deleting a project returns items to the
people who made them.

### D60: The audit log is the query history of audited connections

Auditing is switched on per connection. Statements from jobs, automations, table browsing, charts and
EXPLAIN ANALYZE are recorded too, but hidden from the user's own history. Clearing the history hides
audited rows instead of deleting them, and they outlive the connection. Administrators see every
row; others see those of connections they own. Invitations work without e-mail: the admin copies a
link whose token is in the URL fragment (so it never reaches a server log), is stored only as a hash
and lasts 7 days. Open tabs are saved per user on the server and restored in another browser.

### D61: The AI assistant can suggest, not act

Optional and off until an administrator chooses a provider: Claude through the Anthropic SDK, or any
OpenAI-compatible server, including a local one. The server sends SQL text, the question, an
estimated execution plan and table and column names with types. It never sends rows, and the panel
says what is sent. The assistant has no tools. SQL blocks in an answer get an "Insert into editor"
button, which adds the statement after the current one and selects it; running it goes through the
normal checks. The key is encrypted, never returned, and must be entered again when the provider or
address changes. Only the configured key is used, never credentials from the server's environment.
With supported Claude models at the default address, the API's server-side fallback is on: when a
safety check declines a question, another Claude model may answer it. Conversations stay in the
browser's memory.

### D62: One listener turns keys into commands

`lib/shortcuts.ts` holds the commands and their default keys; a single capture-phase listener looks
up the pressed key and calls the handler registered by the mounted feature (`useCommands`). Query
commands react only while the focus is in their tab. The command palette lists the same registry.
Browsers do not let a page take Ctrl+W, so closing a tab also has Alt+W. Preferences are kept per
browser. The date format changes grid display only: editing, copying and exporting keep the
database's text, nothing is converted between time zones, and fractions and offsets stay visible.

### D63: Monaco without its extra languages, and an automated accessibility scan

The app imports Monaco's editor features plus the SQL, MySQL and PostgreSQL grammars instead of the
full entry, which brought 80 languages and the TypeScript, CSS, HTML and JSON services. Administration,
object lists and large dialogs load on demand. Hashed files are cached for a year and `index.html` is
revalidated. `e2e/phase10-accessibility.spec.ts` checks the main screens with axe (WCAG 2.1 A and AA)
in both themes. Monaco is excluded because it brings its own accessibility support. Workspace tabs
close with Delete or the shortcut; the × is for the mouse only, since a tab must not contain a button.

### D64: The desktop app is TreeDB, a brand switched on at build time (desktop)

The desktop app is Electron with electron-builder (D35, D37), and its window shows the shared web
frontend from `apps/web`, served by the bundled server. So the rebrand cannot edit the web app's
name, colors or logo: `packages/shared/src/brand.ts` holds two brands, `default` (the web, as before)
and `treedb`. `VITE_BRAND=treedb` is set only by `apps/desktop/scripts/bundle.mjs`, which builds the
web app a second time into `apps/web/dist-desktop`; `apps/web/dist` (the web deployment) is built
without it. In the TreeDB build a Vite plugin adds `class="brand-treedb"` to `<html>`, the TreeDB
title and favicon, and `@/lib/brand-logo` resolves to the logo files (the web build aliases it to an
empty module, so its bundle carries none of them). Everything brand-specific reads the brand config:
product names (i18n `{{app}}` / `{{product}}` variables), the `<Logo>` component, Monaco themes
`treedb-light` / `treedb-dark`, the chart palette, and the production marker.

- **Red theme.** The CSS variables (`--primary`, `--ring`, `--accent`, `--destructive`, neutrals in
  zinc) are overridden under `.brand-treedb` and `.brand-treedb.dark`, plus `brand-50…950` Tailwind
  colors. Components already used the `primary` tokens; the remaining blue/sky/indigo/cyan classes
  mean something else (engine badges, JSON and binary values, foreign keys, info notices, connection
  color choices) and stay. Pending edits stay amber; inserted rows green.
- **Contrast (WCAG AA).** White on red-600 4.83:1 and red-600 on white 4.83:1 (light primary, links,
  focus ring). In dark mode red-400 is the primary: on zinc-950 7.19:1, but white text on it would be
  2.8:1, so dark buttons use red-950 text (5.84:1). Destructive: white on red-800 8.31:1; the dark
  outline style red-400 on zinc-900 6.40:1. Selected rows and navigator nodes keep 14:1 or more.
- **Brand red vs danger.** Destructive buttons are filled red-800 with an icon in light mode and a
  red-400 outline in dark mode. Production connections are marked with amber diagonal stripes and a
  "PRODUCTION" label (navigator band and badge, tab underline, status bar, confirmation dialogs,
  query editor band) instead of a red band. The web brand keeps its red band.
- **Renamed in the desktop app only:** product name, `appId com.treedb.app`, installer names,
  icons, window and menu titles, About box, splash screen, the `@treedb/desktop` package, the preload
  bridge (`window.treedb`, IPC `treedb:*`) and desktop env vars (`TREEDB_*`, with `DBSTUDIO_*` still
  read once with a deprecation warning). The web app, server, `@dbstudio/*` packages, Docker test
  databases and the connections export format (`dbstudio-connections`, so old exports still import)
  are unchanged.
- **Icons** live in `apps/desktop/resources` (electron-builder's `buildResources`; `build/` is the
  staging folder): `icon.icns` (mark at 824/1024 px, Apple's grid), `icon.ico` (16–256 px PNG
  entries), `icons/NxN.png` for Linux, made from `resources/brand/treedb-mark.svg` by
  `scripts/icon.mjs`. There is no tray; `tray-16/32.png` are generated for when there is one.
- **Keeping the user's data.** The data folder follows the app name (`…/DBStudio` → `…/TreeDB`). On
  the first start, before anything opens it, `src/legacy.ts` copies the old folder (app DB with
  connections and encrypted credentials, Local Storage with settings and layout, query history,
  files) without caches and locks, and leaves the old folder untouched. The master key is sealed with
  the OS keychain under the app name ("DBStudio Safe Storage" on macOS), which the new name cannot
  read through `safeStorage`. So the copied `master-key.bin` is unsealed once: on Windows the copied
  `Local State` makes `safeStorage` read it directly; on macOS the old keychain password is read with
  `security` (macOS asks the user to allow it once) and the Chromium `v10` format is decrypted
  (PBKDF2-SHA1 "saltysalt", AES-128-CBC); on Linux the old keyring secret or the no-keyring default.
  The key is then sealed for TreeDB. If none works, TreeDB starts with a new key and tells the user
  to enter saved passwords again.

### D65: Pasting into result cells: root causes and behavior

Reported: text could not be pasted into a cell of a query result in the desktop app. The likely
causes were each checked:

1. **Edit menu (Electron):** not a cause. The menu already had `role: 'editMenu'` (undo, redo, cut,
   copy, paste, select all), so ⌘V reaches the page. A desktop test checks Paste stays bound.
2. **Key handlers swallowing the paste:** a cause. The cell editor's `<input>` is rendered inside
   the grid's scroll container, whose `onPaste` handled every paste event that bubbled up. It called
   `preventDefault()` and wrote the text to the selection as a grid paste, so the text never reached
   the input, and the editor then committed its old text on blur. `Grid` now leaves pastes whose
   target is a text field to the browser. No shortcut is bound to Mod+V.
3. **Clipboard permission:** a cause for the context menu's Paste. It used
   `navigator.clipboard.readText()`, which the desktop shell's permission handler denied (it refused
   every permission). The preload bridge now offers `window.treedb.clipboard.readText()`, read in the
   main process for the trusted page only, and `clipboard-read` / `clipboard-sanitized-write` are
   allowed for the local server's origin only.
4. **Grid library:** not applicable. The grid is our own virtualized component (no AG Grid), and
   block paste was implemented in it.
5. **Read-only results:** a cause. A query result was shown in a read-only grid with no paste
   handling and no feedback, and editing needed the "Edit" button first. Now a paste into a plain
   single-table SELECT result switches it to editing and applies the paste once the table's key is
   known. Other results (joins, aggregates, expressions) show a "Read-only" badge on the result
   tab and say why in a toast; their Paste menu item is disabled with the reason as its tooltip.

Behavior, shared by query results and the table data viewer: a block is parsed as TSV (quoted cells
with tabs and line breaks, `\r\n`); text without tabs or line breaks is one literal cell; one value
into a selected range fills it. Values are converted to the column type (number, big integer kept
as text, boolean, date, time, date-time, JSON). A value that does not fit is left out and the cell
is outlined with the reason as its tooltip. An empty string stays an empty string; the exact text
`NULL` is SQL NULL while the preference "Paste 'NULL' as NULL" is on (default). A block that goes
past the last row asks before adding rows. The paste is one undo step in the pending changes and is
saved only with Apply, through the SQL preview. Read-only connections and the Viewer role block it
like any edit.

### D66: TreeDB is desktop-only

From v2.1.0 the repo builds only the TreeDB desktop app. The web version (DBStudio Web) is archived
at the tag `web-archive-final`. Details are in `docs/DESKTOP_ONLY_MIGRATION.md`.

- **Code moved, not rewritten:** `apps/web` became `packages/ui` and `apps/server` became
  `packages/core` (git mv, so history follows). The scopes `@dbstudio/*` became `@treedb/*`.
- **HTTP + WebSocket over loopback stays.** Moving every route to Electron IPC would rewrite the
  whole API and its tests for no gain in safety. The server listens only on `127.0.0.1` on a random
  port, and the session cookie set by the main process remains the guard against other local
  programs (D35). The cookie is renamed `treedb_session`.
- **Removed as shared-server only:**
  - sign-in, registration, invitations and sign-out;
  - user management, projects and sharing;
  - the network allow/block policy;
  - argon2 password hashing;
  - the PostgreSQL app-DB option and the server-mode env vars;
  - `apps/worker`, `.env.example`, and the `appdb` and `jobs-redis` containers;
  - the `VITE_BRAND` switch (TreeDB red is the only theme).
- **Kept on purpose:**
  - The `users`, `projects` and `connection_shares` tables and the role column stay, so old app
    databases still migrate. The server's role and ownership checks stay and pass for the one
    local admin.
  - Rate limits on connection tests and AI calls stay.
  - The localStorage keys keep their `dbs-` prefix, so saved tabs and preferences come back.
- **Name compatibility:**
  - Backups now start with `@treedb:backup` and mark objects with `@treedb:object`; restore still
    reads `@dbstudio:object`.
  - Connection exports are `treedb-connections`; import still accepts `dbstudio-connections`.
- **Host check:** with the network policy gone, `HostResolver` only checks that a name resolves
  and then connects by name. That also fixes `localhost` resolving to `::1` first and failing
  against IPv4-only servers.
- **E2E:** all Playwright tests run against the Electron app (`e2e/app.ts`). Tests that only made
  sense for the browser app (network policy, the SQLite folder allow-list, collaboration) were
  removed. The accessibility test injects axe-core itself, because `@axe-core/playwright` needs
  `newPage`, which Electron does not support.

### D67: No services to replace

Step 5 of the migration asked to replace server-only services with local ones. None were needed.

- The desktop app already used embedded **PGlite** (Postgres in WASM) in the user data folder
  rather than SQLite. Switching to SQLite would mean a second Drizzle dialect and a data migration,
  for no benefit, so PGlite stays.
- Jobs and the scheduler already ran in the server process (D43, D53). BullMQ was never imported.
- The master key was already random and sealed by the OS keychain (`safeStorage`).

Existing desktop data needs no migration beyond the DBStudio → TreeDB folder copy from v2.0.0
(D64).

### D68: Updates from GitHub Releases

- **electron-updater** with the GitHub provider, fixed to `sekliheng/TreeDB`, release type
  `release`. The repo is public, so no token is needed, and none is shipped. No setting can change
  the feed. Downloads are checked against the SHA-512 values in `latest*.yml`.
- **Timing:** the app checks 10 s after start and every 6 h. Offline errors are silent unless the
  user asked for the check. Auto-download is off by default (Settings › Updates), and install on
  quit is on.
- **Rules:** never downgrade (`allowDowngrade = false`, plus our own semver comparison). Drafts are
  never visible to the provider. Pre-releases are offered only with "Include beta versions".
  Automatic checks stay quiet about a skipped version; a manual check still shows it, marked as skipped. Settings live
  in `userData/updates.json`.
- **macOS:** Squirrel.Mac installs only an update signed like the running app. TreeDB checks
  `codesign` for a "Developer ID Application" authority. Without one it only notifies, and
  "Download" opens the release page. Windows NSIS builds install unsigned. Linux is no longer
  built.
- **Before restarting:** the UI lists work a restart would lose or interrupt (running queries, open
  transactions, pending grid edits, unsaved designers, running jobs, query tabs never saved as a
  query) and saves the workspace before `quitAndInstall`.
- **Testing:** e2e tests serve a fake newer version with electron-updater's generic provider,
  through `dev-app-update.yml` in the staged app. That file is used only when not packaged and is
  excluded from installers. The download test zips Electron's own signed bundle, because
  Squirrel.Mac validates the bundle. Installing in a development build fails by design; the error
  is shown with Retry and "Open download page".

### D69: Ad-hoc signature for macOS builds without a certificate

Without a certificate electron-builder skips signing, and the leftover linker signature of the
Electron binary does not cover the bundle's resources. macOS calls such an app "damaged" once it is
downloaded, and Privacy & Security shows no **Open Anyway**. An `afterPack` hook
(`apps/desktop/scripts/adhoc-sign.mjs`) signs the app ad hoc and verifies it, so a bad signature
fails the build. It is a hook rather than `mac.identity: '-'` so that a Developer ID certificate,
once configured, still signs over it. Gatekeeper still warns until the app is notarized.
