import { BrowserWindow, clipboard, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';

const SQLITE_FILTERS = [
  { name: 'SQLite databases', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] },
  { name: 'All files', extensions: ['*'] },
];

/** Whether an IPC call comes from the page of the local server (not another origin). */
export const trustedSender =
  (serverOrigin: () => string | undefined) =>
  (e: IpcMainInvokeEvent): boolean => {
    const origin = serverOrigin();
    const frame = e.senderFrame?.url;
    return Boolean(origin && frame && new URL(frame).origin === origin);
  };

/** Handlers for the preload bridge. Only the window showing the local server may call them. */
export function registerIpc(serverOrigin: () => string | undefined): void {
  const trusted = trustedSender(serverOrigin);

  ipcMain.handle('treedb:clipboard-read', (e) => (trusted(e) ? clipboard.readText() : ''));

  ipcMain.handle('treedb:pick-sqlite-file', async (e, mode: unknown) => {
    if (!trusted(e)) return null;
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    if (mode === 'create') {
      const r = win
        ? await dialog.showSaveDialog(win, {
            title: 'New SQLite database',
            defaultPath: 'database.db',
            filters: SQLITE_FILTERS,
          })
        : await dialog.showSaveDialog({
            title: 'New SQLite database',
            defaultPath: 'database.db',
            filters: SQLITE_FILTERS,
          });
      return r.canceled ? null : (r.filePath ?? null);
    }
    const opts = {
      title: 'Open SQLite database',
      properties: ['openFile' as const],
      filters: SQLITE_FILTERS,
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
}
