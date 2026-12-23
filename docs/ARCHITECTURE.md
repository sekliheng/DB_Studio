# Architecture

## Overview

TreeDB is one Electron app. The main process starts the local server in a utility process and
opens a window that loads the UI from that server. Nothing runs outside the app except the user's
own databases.

```
 TreeDB.app / TreeDB.exe
 ┌──────────────────────────────────────────────────────────────────────────────────┐
 │ Main process (apps/desktop)                                                      │
 │  window · menu · splash · keychain (safeStorage) · DBStudio data migration       │
 │  updater (electron-updater ──HTTPS──▶ github.com/sekliheng/TreeDB releases)      │
 │      │ starts, passes master key + port            ▲ preload bridge (IPC):       │
 │      ▼                                             │ clipboard, files, updates   │
 │ ┌──────────────────────────────────┐        ┌──────┴───────────────────────────┐ │
 │ │ Utility process (packages/core)  │  HTTP  │ Renderer (packages/ui)           │ │
 │ │ Fastify on 127.0.0.1:<random>    │◀──────▶│ React · TanStack Query · Zustand │ │
 │ │  routes (zod) · WebSocket hub    │   WS   │ Monaco · Grid · React Flow       │ │
 │ │  session pool ─▶ drivers ────────┼──┐     │ ECharts                          │ │
 │ │  jobs · scheduler (in process)   │  │     └──────────────────────────────────┘ │
 │ │  app DB: PGlite (userData/appdb) │  │                                          │
 │ └──────────────────────────────────┘  │                                          │
 └───────────────────────────────────────┼──────────────────────────────────────────┘
                                         │ TCP / SSH tunnel / file
                                         ▼
                 MySQL · MariaDB · PostgreSQL · SQL Server · Oracle · SQLite · MongoDB · Redis
```

## Packages

| Package             | Depends on                 | Role                                                                                     |
| ------------------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| `@treedb/desktop`   | shared (types), core, ui   | Electron shell: main process, preload, menu, updater. Bundles the others (`bundle.mjs`). |
| `@treedb/core`      | shared, drivers, sql-tools | Local HTTP + WS API, session pool, jobs and scheduler, app DB.                           |
| `@treedb/ui`        | shared, sql-tools          | The renderer. It never imports drivers; it only knows `capabilities` sent by the server. |
| `@treedb/shared`    | zod                        | API contract: request/response schemas, engines, error shape, brand, update types.       |
| `@treedb/drivers`   | shared                     | `DatabaseDriver` interface, registry, and one adapter per engine.                        |
| `@treedb/sql-tools` | shared                     | Splitter, formatter, autocomplete, schema diff, model ↔ table conversion, SELECT parser. |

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
- **Host check**: before any connect, `services/hosts.ts` checks that the host name resolves, so the
  error says so clearly. The driver then connects by name, so `localhost` works over IPv4 or IPv6.
  Connection tests are rate-limited.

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
- UI features: `automation/`, `generate/`, `monitor/`, `charts/`. All charts draw through
  `components/EChart.tsx`, which is loaded only when a chart is shown.

## NoSQL and the assistant (Phase 10)

- `routes/nosql.ts` calls `driver.mongo` / `driver.redis`. UI features: `mongo/`, `redis/` and the
  shared change preview in `nosql/` (D58).
- `recordHistory` in `services/changes.ts` writes both the history and the audit log (D60).
- `packages/core/src/ai/`: `settings.ts` (provider and encrypted key), `prompt.ts` (rules and schema
  text), `providers.ts` (one streaming function per provider). `POST /api/ai/ask` answers with
  newline-delimited JSON events. The UI side is `features/ai/` (D61).

## Shortcuts and commands

`lib/shortcuts.ts` defines every command and its default keys. A feature handles commands with
`useCommands({ save: … }, scopeRef)`; `OverlayHost` mounts the only key listener, the command palette
and the preferences (D62).

## Security of the local server

- The server listens on `127.0.0.1` only, on a random port. The main process creates the one local
  admin and a session, and sets the session cookie (`treedb_session`, `httpOnly; SameSite=Strict`)
  in the window's session before it loads the UI. Other local programs cannot call the API without
  that random 256-bit token (D35). Only the token's SHA-256 is stored.
- There are no sign-in pages, accounts or roles to manage: the role and ownership checks remain in
  the server and pass for the local admin (D66).
- The preload bridge exposes only the functions listed in `apps/desktop/src/preload.ts`, and the
  main process answers only the trusted page (`trustedSender`).
- Secrets use `SecretBox` (AES-256-GCM, random 96-bit IV, `v1:` envelope). The owning record's id
  is the AAD, so a ciphertext cannot be moved to another row. The master key is random, sealed by
  the OS keychain (`safeStorage`) and passed to the server as `APP_MASTER_KEY`. pino redacts
  cookies, auth headers and any `password`/`privateKey`/`passphrase`/`apiKey` field.

## App metadata DB

Drizzle schema in `packages/core/src/db/schema.ts`; migrations in `packages/core/drizzle/`, applied at
startup. The database is embedded **PGlite** (Postgres compiled to WASM): `pglite://<userData>/appdb`
in the app and `pglite://memory` in tests (D67).

## Updates

`apps/desktop/src/updater.ts` runs electron-updater in the main process; the pure rules (version
order, skip, beta, settings) are in `update-logic.ts` with unit tests. The feed is fixed in
`electron-builder.yml` (`provider: github`, `sekliheng/TreeDB`) and cannot be changed by settings.
The main process sends status snapshots to the renderer (`treedb:updates:status`). The UI in
`packages/ui/src/features/updates/` shows the dialog, the status bar indicator, the Settings section
and the "What's new" panel. Before a restart it lists unsaved work (`unsaved.ts`) and saves the
workspace. On macOS an update installs only when the running app is signed with a Developer ID;
otherwise TreeDB opens the release page (D68).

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
`features/workspace/Workspace.tsx`. Tabs persist in localStorage (`dbs-workspace:<userId>`, the
old key name kept so existing tabs come back) and in the app DB (`stores/workspace-sync.ts`).
