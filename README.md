# DBStudio Web

A browser-based database administration and development tool for MySQL, MariaDB, PostgreSQL,
SQL Server, Oracle, SQLite, MongoDB and Redis.

It has a SQL editor with autocomplete and visual explain, a data grid, object designers, import and
export, data transfer, structure and data sync, backups, ER models, a query builder, charts, scheduled
jobs, a server monitor, connection sharing, an audit log and an optional AI assistant. It also runs as
a desktop app, **TreeDB** (below).

**Status:** all planned phases are complete. Known limits are in [docs/PROGRESS.md](docs/PROGRESS.md).

## Quick start

Requires Node 22, pnpm 12 and Docker.

```bash
cp .env.example .env
# set APP_MASTER_KEY: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
pnpm install
pnpm db:up        # test databases (add SQL Server + Oracle with: pnpm db:up:all)
pnpm dev          # http://localhost:5173. The first account you create is the admin.
```

- Conventions, commands and test DB credentials: [CLAUDE.md](CLAUDE.md)
- Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Decisions: [docs/DECISIONS.md](docs/DECISIONS.md) · Spec: [docs/SPEC.md](docs/SPEC.md)

## Desktop app: TreeDB

<img src="docs/assets/treedb-logo.png" alt="TreeDB" height="56">

The desktop app is called **TreeDB**: the same tool in its own window, with a red theme, its own
logo and no sign-in. It runs the server on a private loopback port and keeps its data (embedded app
database, settings, history) in the user data folder, with the master key sealed by the OS keychain.
Installers for macOS, Windows and Linux are attached to each
[GitHub release](https://github.com/sekliheng/DB_Studio/releases).

```bash
pnpm desktop:start   # build with the TreeDB brand and launch
pnpm desktop:dist    # installers in apps/desktop/release
pnpm test:desktop    # Playwright tests against the desktop app
```

Coming from the earlier desktop app (DBStudio)? On its first start TreeDB copies your connections,
saved passwords, settings and history from the old data folder and leaves the old folder alone. On
macOS it asks once for permission to read the old keychain entry. The desktop app reads `TREEDB_*`
environment variables (`TREEDB_LOG_LEVEL`); the old `DBSTUDIO_*` names still work for now.
