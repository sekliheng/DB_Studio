# Changelog

## Unreleased

- TreeDB is now desktop-only; the web version was removed (archived at tag `web-archive-final`).
- Added automatic update checking from GitHub Releases (Help › Check for Updates…).
- No separate server, PostgreSQL or Redis is needed; data is stored locally.
- Linux builds were dropped; installers are built for macOS and Windows.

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
