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
  /** App updates from GitHub Releases (see updater.ts). */
  updates: {
    get: () => ipcRenderer.invoke('treedb:updates:get'),
    check: () => ipcRenderer.invoke('treedb:updates:check'),
    download: () => ipcRenderer.invoke('treedb:updates:download'),
    cancel: () => ipcRenderer.invoke('treedb:updates:cancel'),
    install: () => ipcRenderer.invoke('treedb:updates:install'),
    skip: (version: string) => ipcRenderer.invoke('treedb:updates:skip', String(version)),
    later: () => ipcRenderer.invoke('treedb:updates:later'),
    openDownloadPage: () => ipcRenderer.invoke('treedb:updates:open-page'),
    setSettings: (patch: unknown) => ipcRenderer.invoke('treedb:updates:set-settings', patch),
    whatsNew: () => ipcRenderer.invoke('treedb:updates:whats-new'),
    whatsNewSeen: () => ipcRenderer.invoke('treedb:updates:whats-new-done'),
    /** Calls back with each new state; returns the unsubscribe function. */
    onStatus: (cb: (snapshot: unknown) => void) => {
      const listener = (_e: unknown, snapshot: unknown) => cb(snapshot);
      ipcRenderer.on('treedb:updates:status', listener);
      return () => void ipcRenderer.removeListener('treedb:updates:status', listener);
    },
    /** Help › Check for Updates… was chosen: show the update dialog. */
    onShow: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on('treedb:updates:show', listener);
      return () => void ipcRenderer.removeListener('treedb:updates:show', listener);
    },
  },
});
