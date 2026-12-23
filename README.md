<p align="center"><img src="docs/assets/treedb-logo.png" alt="TreeDB" height="72"></p>

# TreeDB

TreeDB is a desktop app for working with databases: MySQL, MariaDB, PostgreSQL, SQL Server, Oracle,
SQLite, MongoDB and Redis.

It has:

- a SQL editor with autocomplete and visual explain
- an editable data grid (paste from Excel or Google Sheets)
- table, view and routine designers
- import and export, and data transfer between servers
- structure and data sync, backup and restore
- ER models and a query builder
- charts, a server monitor and scheduled jobs
- an audit log and an optional AI assistant

It runs on your computer with nothing else to install: no server, no account, no separate database.

## Download

Get the latest installer from [GitHub Releases](https://github.com/sekliheng/TreeDB/releases/latest).

| System                             | File                         |
| ---------------------------------- | ---------------------------- |
| macOS, Apple Silicon (M1/M2/M3/M4) | `TreeDB-x.y.z-mac-arm64.dmg` |
| macOS, Intel                       | `TreeDB-x.y.z-mac-x64.dmg`   |
| Windows 10/11 (64-bit)             | `TreeDB-Setup-x.y.z.exe`     |

**System requirements:** macOS 12 Monterey or later, or Windows 10/11 64-bit.

The installers are not code-signed yet, so the first time you open TreeDB the system warns you:

- **macOS:** right-click TreeDB in Applications and choose **Open**, or go to System Settings ›
  Privacy & Security and click **Open Anyway**.
- **Windows:** when SmartScreen says "Windows protected your PC", click **More info** › **Run
  anyway**.

## Updates

TreeDB checks GitHub Releases for a new version 10 seconds after it starts and then every 6 hours.
You can also check yourself with **Help › Check for Updates…** (macOS: **TreeDB › Check for
Updates…**). When a new version is out, TreeDB shows its release notes and offers **Download &
Install**, **Later** or **Skip This Version**. Settings › Updates turns automatic checks, automatic
downloads and beta versions on or off.

- **Windows:** TreeDB downloads the update and installs it when you restart (or when you quit).
- **macOS:** until the app is signed with an Apple Developer ID, macOS refuses to install updates
  automatically. TreeDB tells you about the new version and opens its download page instead.

TreeDB only downloads updates from this repository's GitHub Releases over HTTPS. It checks each
download against the SHA-512 checksum in the release, and it never downgrades. The update check
sends no information about you or your databases.

Users of v2.0.0 have to install v2.1.0 once by hand, because v2.0.0 has no update checker.

### Publishing a new version

1. Bump `version` in `apps/desktop/package.json`.
2. Add a `## vX.Y.Z` section to `CHANGELOG.md`. It becomes the release notes and what users see in
   the update dialog.
3. Commit, push to `main`, then tag: `git tag -a vX.Y.Z -m "TreeDB vX.Y.Z"` and
   `git push origin vX.Y.Z`.
4. `.github/workflows/release-desktop.yml` runs the checks, builds the macOS and Windows
   installers, and publishes the release with the update files (`latest-mac.yml`, `latest.yml`,
   `.zip`, `.blockmap`) and `SHA256SUMS.txt`. Running copies of TreeDB find the update on their
   next check.

A tag with a hyphen (`v2.2.0-beta.1`) is published as a pre-release. Only users who turned on
"Include beta versions" are offered it.

## Development

Requires Node 22, pnpm 12 and Docker (Docker is only for the test databases).

```bash
pnpm install
pnpm db:up        # test databases (add SQL Server and Oracle with: pnpm db:up:all)
pnpm dev          # build and start TreeDB
pnpm package      # installers for this OS in apps/desktop/release
```

Run the checks with `pnpm check` (format, lint, typecheck, build, unit tests and the Playwright
tests against the Electron app).

- Conventions, commands and test database logins: [CLAUDE.md](CLAUDE.md)
- Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Decisions:
  [docs/DECISIONS.md](docs/DECISIONS.md) · Progress: [docs/PROGRESS.md](docs/PROGRESS.md)

### Coming from DBStudio

On its first start, TreeDB copies your connections, saved passwords, settings and history from the
old DBStudio data folder, and leaves the old folder untouched. On macOS it asks once for permission
to read the old keychain entry. TreeDB reads `TREEDB_*` environment variables (for example
`TREEDB_LOG_LEVEL`). The old `DBSTUDIO_*` names still work, with a warning.

TreeDB used to have a web version, DBStudio Web. It was removed in v2.1.0 and is archived at the tag
[`web-archive-final`](https://github.com/sekliheng/TreeDB/tree/web-archive-final).
