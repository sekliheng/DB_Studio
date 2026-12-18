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
