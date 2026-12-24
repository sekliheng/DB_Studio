# Changelog

## v2.1.1

TreeDB desktop app, 2026-12-24.

This release has macOS installers only (Apple silicon and Intel).

- **Fixed:** the macOS app had an invalid signature, so macOS could refuse to open a downloaded copy
  without showing **Open Anyway** in System Settings › Privacy & Security. The app now has a valid
  ad-hoc signature. It is not notarized by Apple yet, so macOS still warns the first time you open
  it.

## v2.1.0

TreeDB desktop app, 2026-12-23.

> **Users on v2.0.0 must download and install v2.1.0 once by hand. After that, updates are automatic.** (v2.0.0 has no update checker.)

This release has macOS installers only (Apple silicon and Intel). The Windows installer will come
in a later release.

- **Changed:** TreeDB is now a desktop-only app for macOS and Windows. The web version was removed
  (archived at tag `web-archive-final`) and Linux builds were dropped.
- **Added:** automatic update checking from GitHub Releases (Help › Check for Updates…; on macOS
  TreeDB › Check for Updates…). TreeDB checks shortly after it starts and every 6 hours, shows the
  release notes, and offers Download & Install, Later or Skip This Version. It warns about unsaved
  work before restarting, and shows "What's new" after an update. Settings › Updates has automatic
  checks, automatic downloads and beta versions. On macOS, unsigned builds tell you about a new
  version and open its download page instead of installing it.
- **Changed:** no separate server, PostgreSQL or Redis is needed; data is stored locally, and data
  from earlier versions (including DBStudio) is migrated automatically.
- **Fixed:** connecting to `localhost` when the database server listens on IPv4 only.

## v2.0.0

TreeDB desktop app, 2026-12-23.

- **Rebrand:** the desktop app is now **TreeDB**, with a new name, logo and app icons and a red theme
  in light and dark mode, plus a splash screen and an About box. The web version keeps its name and
  look.
- **Fixed:** pasting text into query result cells: into a single cell (while editing, or into a
  selected cell), multi-cell blocks copied from Excel or Google Sheets, and Cmd+V on macOS. Values
  are checked against the column type, a paste past the last row asks before adding rows, undo
  takes back a whole paste, and changes are saved with Apply through the SQL preview. Read-only
  results say why a paste was not applied. The table data viewer behaves the same way.
- **Changed:** production connections are now marked with an amber striped band and a "PRODUCTION"
  label (navigator, tabs, status bar, query editor and confirmation dialogs), since red is now the
  brand color.
- **Migration:** settings, saved connections and credentials are moved automatically from the old
  DBStudio data folder on first start (the old folder is left untouched). On macOS the app asks once
  for access to the old keychain entry. `TREEDB_*` environment variables replace `DBSTUDIO_*`;
  the old names still work, with a warning.
