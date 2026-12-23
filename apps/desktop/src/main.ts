import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeTheme,
  session,
  shell,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import { loadMasterKey } from './master-key.js';
import { registerIpc, trustedSender } from './ipc.js';
import { desktopEnv, migrateLegacyData } from './legacy.js';
import { buildMenu } from './menu.js';
import { showSplash } from './splash.js';
import { setupUpdater } from './updater.js';
import { windowState } from './window-state.js';

/**
 * TreeDB desktop shell. The bundled server runs in an Electron utility process on a random
 * loopback port; the window loads the web UI from it, signed in as the local user with a session
 * cookie the shell sets. Nothing listens on a public interface.
 */

const APP_NAME = 'TreeDB';
const HOMEPAGE = 'https://github.com/sekliheng/TreeDB';
app.setName(APP_NAME);
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  copyright: 'Copyright © 2026 TreeDB',
  website: HOMEPAGE,
});

// Tests point the app-data folder elsewhere to exercise the migration below.
if (process.env.TREEDB_TEST_APP_DATA) {
  app.setPath('appData', process.env.TREEDB_TEST_APP_DATA);
  app.setPath('userData', join(process.env.TREEDB_TEST_APP_DATA, APP_NAME));
}

// Before anything opens the data folder: bring the old DBStudio data over on TreeDB's first start
// (skipped when a test or the user passes --user-data-dir).
const migrated = app.commandLine.hasSwitch('user-data-dir')
  ? false
  : migrateLegacyData(app.getPath('appData'), app.getPath('userData'));

if (!app.requestSingleInstanceLock()) app.quit();

/** Folder with main.cjs, server/, web/ and drizzle/ (inside the app bundle when packaged). */
const appRoot = app.getAppPath();
const resources = app.isPackaged ? process.resourcesPath : appRoot;

let server: UtilityProcess | null = null;
let win: BrowserWindow | null = null;
let quitting = false;

interface Ready {
  type: 'ready';
  port: number;
  token: string;
}

function startServer(userData: string, masterKey: string): Promise<Ready> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(join(appRoot, 'server', 'desktop-main.mjs'), [], {
      serviceName: 'TreeDB server',
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        APP_MASTER_KEY: masterKey,
        APP_DB_URL: `pglite://${join(userData, 'appdb')}`,
        FILES_DIR: join(userData, 'files'),
        APP_MIGRATIONS_DIR: join(resources, 'drizzle'),
        STATIC_DIR: join(resources, 'web'),
        LOG_LEVEL: desktopEnv('LOG_LEVEL') ?? 'warn',
        // The shell signs in once per launch; keep that session for the whole run.
        SESSION_TTL_HOURS: String(24 * 365),
      },
    });
    server = child;
    child.on('message', (msg: Ready | { type: 'error'; message: string }) => {
      if (msg.type === 'ready') resolve(msg);
      else reject(new Error(msg.message));
    });
    child.on('exit', (code) => {
      server = null;
      if (!quitting) {
        reject(new Error(`The TreeDB server stopped (exit code ${code}).`));
        if (win) {
          dialog.showErrorBox(
            APP_NAME,
            `The TreeDB server stopped unexpectedly (exit code ${code}).`,
          );
          app.quit();
        }
      }
    });
  });
}

async function createWindow(url: string, userData: string) {
  const state = windowState(userData);
  win = new BrowserWindow({
    ...state.bounds,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: APP_NAME,
    // Matches the page background, so there is no white flash in dark mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#09090b' : '#ffffff',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      preload: join(appRoot, 'preload.cjs'),
    },
  });
  if (state.maximized) win.maximize();
  state.track(win);
  win.once('ready-to-show', () => win?.show());

  // Stay on the local server; anything else opens in the user's browser.
  const origin = new URL(url).origin;
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, target) => {
    if (new URL(target).origin !== origin) {
      e.preventDefault();
      if (/^https?:/.test(target)) void shell.openExternal(target);
    }
  });
  win.on('closed', () => {
    win = null;
  });
  await win.loadURL(url);
}

async function boot() {
  const userData = app.getPath('userData');
  // An earlier version ran here before (for "What's new" after an update).
  const existingInstall = existsSync(join(userData, 'appdb'));
  // The page may use the clipboard (copy and paste in grids); never camera, notifications, etc.
  let serverOrigin: string | undefined;
  const allowed = (perm: string, origin: string | undefined) =>
    (perm === 'clipboard-read' || perm === 'clipboard-sanitized-write') &&
    Boolean(origin && serverOrigin && new URL(origin).origin === serverOrigin);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) =>
    cb(allowed(perm, wc.getURL())),
  );
  session.defaultSession.setPermissionCheckHandler((_wc, perm, origin) => allowed(perm, origin));
  const splash = showSplash(appRoot);
  // Exports download through the normal Save dialog, starting in the Downloads folder.
  const e2eDownloads = process.env.TREEDB_E2E_DOWNLOADS;
  session.defaultSession.on('will-download', (_e, item) => {
    if (e2eDownloads) {
      // End-to-end tests: save without the dialog and note the finished file.
      const path = join(e2eDownloads, `${Date.now()}-${item.getFilename()}`);
      item.setSavePath(path);
      item.once('done', () => {
        const g = globalThis as { __e2eDownloads?: string[] };
        (g.__e2eDownloads ??= []).push(path);
      });
      return;
    }
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), item.getFilename()) });
  });
  try {
    const { key, protectedByKeychain, lostLegacyKey } = loadMasterKey(userData);
    if (!protectedByKeychain)
      console.warn(
        'TreeDB: no OS keychain available; the master key is stored in a user-only file.',
      );
    if (lostLegacyKey)
      void dialog.showMessageBox({
        type: 'warning',
        title: APP_NAME,
        message: 'Saved passwords could not be moved',
        detail:
          'Your connections, settings and history were copied from DBStudio, but its keychain entry could not be unlocked. Enter saved passwords again where a connection asks for them.',
      });
    const ready = await startServer(userData, key);
    const url = `http://127.0.0.1:${ready.port}`;
    serverOrigin = new URL(url).origin;
    await session.defaultSession.cookies.set({
      url,
      name: 'treedb_session',
      value: ready.token,
      httpOnly: true,
      sameSite: 'strict',
      expirationDate: Math.floor(Date.now() / 1000) + 365 * 24 * 3600,
    });
    const updater = setupUpdater({
      userData,
      appRoot,
      window: () => win,
      trusted: trustedSender(() => serverOrigin),
      existingInstall,
    });
    Menu.setApplicationMenu(
      buildMenu({
        dataDir: userData,
        homepage: HOMEPAGE,
        appRoot,
        migrated,
        checkForUpdates: updater.checkNow,
      }),
    );
    registerIpc(() => serverOrigin);
    await createWindow(url, userData);
    splash?.close();
    app.on('second-instance', () => {
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.focus();
    });
    app.on('activate', () => {
      if (!win) void createWindow(url, userData);
    });
  } catch (err) {
    splash?.close();
    dialog.showErrorBox('TreeDB could not start', err instanceof Error ? err.message : String(err));
    app.exit(1);
  }
}

void app.whenReady().then(boot);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Let the server close database sessions and the app DB cleanly before exiting.
app.on('before-quit', (e) => {
  if (!server || quitting) return;
  quitting = true;
  e.preventDefault();
  const child = server;
  const force = setTimeout(() => child.kill(), 5000);
  child.once('exit', () => {
    clearTimeout(force);
    app.quit();
  });
  child.postMessage({ type: 'shutdown' });
});
