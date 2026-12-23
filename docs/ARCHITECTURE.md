# Architecture

## Overview

```
 Browser (packages/ui)                       Server (packages/core)                    Databases
 ┌──────────────────────┐   REST /api     ┌──────────────────────────────┐
 │ React + TanStack     │ ──────────────▶ │ Fastify routes (zod)         │
 │ Query (server state) │                 │  auth · connections · meta   │
 │ Zustand (UI state)   │   WS /ws        │                              │      ┌──────────┐
 │ Monaco · Grid · Flow │ ◀─────────────▶ │ WebSocket hub                │      │ MySQL    │
 └──────────────────────┘  query, stream, │  execute · stream · cancel   │      │ Postgres │
                           cancel, jobs   │                              │      │ MSSQL …  │
                                          │ Session pool ──▶ drivers ────┼────▶ │          │
                                          │  (user, connection, tab)     │ SSH  └──────────┘
                                          │      │                       │ tunnel
                                          │      ▼                       │
                                          │ App DB (Drizzle: Postgres    │
                                          │  or embedded PGlite)         │
                                          └──────────┬───────────────────┘
                                                     │ BullMQ (Redis :6380)
                                          ┌──────────▼───────────────────┐
                                          │ Worker (apps/worker)         │
                                          │ reserved: jobs and schedules │
                                          │ run in the server (D43, D53) │
                                          └──────────────────────────────┘
```

## Packages

| Package               | Depends on                 | Role                                                                                         |
| --------------------- | -------------------------- | -------------------------------------------------------------------------------------------- |
| `@dbstudio/shared`    | zod                        | API contract: request/response schemas, roles, engines, error shape. Used by web and server. |
| `@dbstudio/drivers`   | shared                     | `DatabaseDriver` interface, registry, and one adapter per engine (from Phase 1).             |
| `@dbstudio/sql-tools` | shared                     | Splitter, formatter, autocomplete, schema diff, model ↔ table conversion, SELECT parser.     |
| `@treedb/core`        | shared, drivers, sql-tools | HTTP + WS API, auth, session pool, app DB.                                                   |
| `@dbstudio/worker`    | shared, drivers, sql-tools | Reserved for heavy jobs. All jobs and the scheduler run in the server (D43, D53).            |
| `@treedb/ui`          | shared                     | The UI. It never imports drivers; it only knows `capabilities` sent by the server.           |

## The driver interface

Source of truth: [`packages/drivers/src/types.ts`](../packages/drivers/src/types.ts). Summary:

```ts
interface DatabaseDriver extends DdlGenerator {
  readonly engine: Engine;
  readonly capabilities: DriverCapabilities; // UI hides what the engine cannot do

  connect(config: ConnectionConfig): Promise<DriverSession>;

  getServerInfo(s): Promise<ServerInfo>; // version, uptime, charset
  listDatabases(s): Promise<string[]>;
  listSchemas(s, database?): Promise<string[]>;
  listObjects(s, path, type: ObjectType): Promise<ObjectSummary[]>;
  getTableStructure(s, ref): Promise<TableStructure>;
  getDDL(s, ref: ObjectRef): Promise<string>;
}

interface DriverSession {
  // one physical connection
  ping();
  close();
  query(sql, params?, { maxRows, timeoutMs, signal, queryId }): Promise<QueryResult>;
  stream(sql, params?, opts): QueryStream; // columns, then batches: bounded memory
  cancel(queryId);
  explain(sql, { analyze }): Promise<ExplainResult>; // normalized PlanNode tree + raw
  beginTransaction();
  commit();
  rollback();
  readonly inTransaction;
  setContext({ database, schema }); // USE / search_path
}

interface DdlGenerator {
  // pure, no I/O; output feeds SQL Preview
  quoteIdent;
  qualify;
  buildCreateTable(table): string[];
  buildAlterTable({ before, after, renamedColumns }): string[]; // minimal diff
  buildDrop;
  buildCreateIndex;
  buildRename;
  buildTruncate;
}
```

`ObjectType` covers table, view, materializedView, function, procedure, trigger, event,
sequence, index, package, synonym, user, role, collection and key. `capabilities.kind`
(`sql` | `document` | `keyValue`) routes MongoDB and Redis to their own UI modules, which use
engine-specific operations behind the same session and pool machinery.

Cell values crossing the wire are JSON-safe: bigints and decimals as strings, binary as
`{ $binary: base64 }`, dates as ISO strings. `ResultColumn.family` tells the grid which
editor to use.

## Connection sessions (Phase 1)

- **Pool key**: `(userId, connectionId, sessionKey)`. `sessionKey` is `"meta"` for the shared
  metadata session, or a tab id when a query tab asks for a dedicated session (transactions,
  session variables, temp tables).
- **Lifecycle**: lazy open; keep-alive `ping` at the connection's interval; idle sessions close
  after a timeout; a session with an open transaction is never reaped silently. The UI warns first.
- **SSH**: the pool opens an `ssh2` forward on a local ephemeral port, then calls
  `driver.connect` with host/port rewritten to that port. Tunnels are reference-counted per pool key.
- **Network policy**: before any connect, the resolved IP is checked against the admin allow/block
  list (`app_settings`). By default it blocks link-local addresses (169.254.0.0/16, which covers
  cloud metadata) and `fd00:ec2::254`. Connection attempts are rate-limited per user.

## Query execution over WebSocket (Phase 2)

```
client → { type: 'query.execute', id, connectionId, sessionKey, sql, params?, maxRows? }
server → { type: 'query.started', id, statementIndex }
server → { type: 'query.columns', id, statementIndex, columns }
server → { type: 'query.rows', id, statementIndex, rows }        // repeated, batched
server → { type: 'query.done', id, statementIndex, affectedRows, durationMs, truncated }
server → { type: 'query.error', id, statementIndex, error: { code, message, statement, position } }
client → { type: 'query.cancel', id }
```

The server splits scripts with `sql-tools/splitStatements` and runs them in order on the tab's
session. Rows stream from `QueryStream.batches`; when the socket's buffered amount is high the
server stops pulling (backpressure), so a 1M-row result never sits in server memory. The grid
keeps a bounded window and pages beyond it with `LIMIT/OFFSET`.

## Data-changing actions

Every mutation follows **build → preview → confirm → execute**:

1. The UI sends an intent (for example, a table designer diff or a grid change set) to a
   `/preview` endpoint.
2. The server calls the driver's DDL/DML generators and returns `string[]` of statements.
3. `SqlPreviewDialog` shows them. Production connections and destructive statements need
   an explicit confirmation.
4. The UI sends the same intent plus a hash of the previewed SQL to `/execute`. The server
   regenerates, checks that the hash matches (so what runs is exactly what was shown), and runs
   it in a transaction where the engine supports transactional DDL.

## Automation, monitor and charts (Phase 9)

- `packages/core/src/automation/`: `scheduler.ts` claims due automations, `executor.ts` runs the steps
  as a job, `notify.ts` sends email (`services/smtp.ts`) and webhooks.
- `packages/core/src/generate/`: generator suggestions, value generation and the insert job.
- `routes/monitor.ts` calls `driver.monitor`; `routes/charts.ts` runs chart queries in their own
  sessions and stores charts and dashboards.
- Web features: `automation/`, `generate/`, `monitor/`, `charts/`. All charts draw through
  `components/EChart.tsx`, which is loaded only when a chart is shown.

## NoSQL, collaboration and the assistant (Phase 10)

- `routes/nosql.ts` calls `driver.mongo` / `driver.redis`. Web features: `mongo/`, `redis/` and the
  shared change preview in `nosql/` (D58).
- `services/projects.ts` decides who sees and edits shared items; `services/connections.ts` resolves
  a user's access to a connection. A shared connection at view level gets a read-only session, so the
  pool key includes the access mode (D59).
- `recordHistory` in `services/changes.ts` writes both the history and the audit log (D60).
- `packages/core/src/ai/`: `settings.ts` (provider and encrypted key), `prompt.ts` (rules and schema
  text), `providers.ts` (one streaming function per provider). `POST /api/ai/ask` answers with
  newline-delimited JSON events. The web side is `features/ai/` (D61).

## Shortcuts and commands

`lib/shortcuts.ts` defines every command and its default keys. A feature handles commands with
`useCommands({ save: … }, scopeRef)`; `OverlayHost` mounts the only key listener, the command palette
and the preferences (D62).

## Auth and security

- Passwords use argon2id (`@node-rs/argon2`, OWASP parameters). Login always runs one verify to
  equalize timing. Login and register are rate-limited to 10 per minute per IP.
- Sessions use a random 256-bit token in an `httpOnly; SameSite=Strict` cookie (`Secure` when
  `COOKIE_SECURE=true`). Only the token's SHA-256 is stored in the `sessions` table. Expired rows
  are purged hourly.
- CSRF: SameSite=Strict, plus JSON-only request bodies.
- Roles: `admin > developer > viewer`. The first registered user becomes admin.
  `requireRole(role)` is a Fastify preHandler. Connection shares (view, use,
  edit) decide what a user may do with a connection they do not own.
- Secrets use `SecretBox` (AES-256-GCM, random 96-bit IV, `v1:` envelope). The owning record's id
  is the AAD, so a ciphertext cannot be moved to another row. The key comes from `APP_MASTER_KEY`.
  pino redacts cookies, auth headers and any `password`/`privateKey`/`passphrase`/`apiKey` field.

## App metadata DB

Drizzle schema in `packages/core/src/db/schema.ts`; migrations in `packages/core/drizzle/`, applied at
startup. `APP_DB_URL`:

- `postgres://…`: production and multi-user deployments.
- `pglite://./data/appdb`: embedded Postgres (WASM), so single-user dev needs no Docker. Same
  schema and migrations. This replaces the spec's SQLite option; see DECISIONS.md.
- `pglite://memory`: tests.

## Frontend structure

```
src/
  components/ui/       shadcn-style primitives (Button, Input, DropdownMenu, Tooltip…)
  components/layout/   AppShell (resizable panels), Toolbar, Navigator, InfoPane, StatusBar
  features/<feature>/  one folder per feature: components, hooks, local stores
  stores/              cross-feature Zustand stores (settings, workspace tabs)
  lib/                 api client, websocket hook, utils
  i18n/locales/en.json every user-facing string
```

Workspace tabs are a discriminated union (`TabKind`). Each feature registers its tab view in
`features/workspace/Workspace.tsx`. Tabs persist per user in localStorage (`dbs-workspace:<userId>`)
so a reload restores them, and are also saved on the server (`stores/workspace-sync.ts`) for other
browsers.
