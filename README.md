# DBStudio Web

A browser-based database administration and development tool for MySQL, MariaDB, PostgreSQL,
SQL Server, Oracle, SQLite, MongoDB and Redis.

It has a SQL editor with autocomplete and visual explain, a data grid, object designers, import and
export, data transfer, structure and data sync, backups, ER models, a query builder, charts, scheduled
jobs, a server monitor, connection sharing, an audit log and an optional AI assistant. It also runs as
a desktop app.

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
