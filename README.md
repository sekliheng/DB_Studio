# DBStudio Web

A browser-based database administration and development tool for MySQL, MariaDB, PostgreSQL,
SQL Server, Oracle, SQLite, MongoDB and Redis.

**Status:** Phase 0 (foundation) is complete. See [docs/PROGRESS.md](docs/PROGRESS.md).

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
