import { contextBridge, ipcRenderer } from 'electron';

/**
 * The only native features the page may use. Runs sandboxed: no Node APIs reach the page, just
 * these calls, which the main process checks come from the local server's origin.
 */
contextBridge.exposeInMainWorld('treedb', {
  /** Native file dialog for a SQLite database: 'open' an existing file or choose where to 'create' one. */
  pickSqliteFile: (mode: 'open' | 'create'): Promise<string | null> =>
    ipcRenderer.invoke('treedb:pick-sqlite-file', mode === 'create' ? 'create' : 'open'),
  /** The system clipboard, read in the main process (no browser permission prompt). */
  clipboard: {
    readText: (): Promise<string> => ipcRenderer.invoke('treedb:clipboard-read'),
  },
});
