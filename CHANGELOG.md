# Changelog

## Unreleased

### Desktop app: TreeDB

- **Rebrand:** the desktop app is now **TreeDB**, with a new logo and app icons, a red theme in light
  and dark mode, a splash screen and an About box. The web version keeps its name and look.
- **Changed:** production connections are marked with an amber striped band and a "PRODUCTION"
  label (navigator, tabs, status bar, query editor and confirmation dialogs).
- **Migration:** on first start, settings, saved connections and credentials are copied
  automatically from the old DBStudio data folder, which is left untouched. On macOS the app asks
  once for access to the old keychain entry. `TREEDB_*` environment variables replace `DBSTUDIO_*`
  (the old names still work, with a warning).

### Fixed

- Pasting text into query result cells: while editing a cell (Cmd/Ctrl+V and right-click › Paste),
  into a selected cell, and multi-cell blocks copied from Excel, Google Sheets or the grid itself,
  with type checks, optional new rows, one-step undo and a preference for pasting `NULL`. Read-only
  results now say why a paste was not applied. The same applies to the table data viewer.
