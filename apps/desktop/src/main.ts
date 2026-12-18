import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  session,
  shell,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import { loadMasterKey } from './master-key.js';
import { registerIpc } from './ipc.js';
import { buildMenu } from './menu.js';
import { windowState } from './window-state.js';

/**
 * DBStudio desktop shell. The bundled server runs in an Electron utility process on a random
 * loopback port; the window loads the web UI from it, signed in as the local user with a session
 * cookie the shell sets. Nothing listens on a public interface.
 */

const HOMEPAGE = 'https://github.com/sekliheng/DB_Studio';
app.setName('DBStudio');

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
      serviceName: 'DBStudio server',
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        APP_MODE: 'desktop',
        APP_MASTER_KEY: masterKey,
        APP_DB_URL: `pglite://${join(userData, 'appdb')}`,
        FILES_DIR: join(userData, 'files'),
        APP_MIGRATIONS_DIR: join(resources, 'drizzle'),
        STATIC_DIR: join(resources, 'web'),
        LOG_LEVEL: process.env.DBSTUDIO_LOG_LEVEL ?? 'warn',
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
        reject(new Error(`The DBStudio server stopped (exit code ${code}).`));
        if (win) {
          dialog.showErrorBox(
            'DBStudio',
            `The DBStudio server stopped unexpectedly (exit code ${code}).`,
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
    title: 'DBStudio',
    backgroundColor: '#ffffff',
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
  // The page never needs camera, notifications, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  // Exports download through the normal Save dialog, starting in the Downloads folder.
  session.defaultSession.on('will-download', (_e, item) => {
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), item.getFilename()) });
  });
  try {
    const { key, protectedByKeychain } = loadMasterKey(userData);
    if (!protectedByKeychain)
      console.warn(
        'DBStudio: no OS keychain available; the master key is stored in a user-only file.',
      );
    const ready = await startServer(userData, key);
    const url = `http://127.0.0.1:${ready.port}`;
    await session.defaultSession.cookies.set({
      url,
      name: 'dbs_session',
      value: ready.token,
      httpOnly: true,
      sameSite: 'strict',
      expirationDate: Math.floor(Date.now() / 1000) + 365 * 24 * 3600,
    });
    Menu.setApplicationMenu(buildMenu({ dataDir: userData, homepage: HOMEPAGE }));
    registerIpc(() => new URL(url).origin);
    await createWindow(url, userData);
    app.on('second-instance', () => {
      if (!win) return;
      if (win.isMinimized()) win.restore();
      win.focus();
    });
    app.on('activate', () => {
      if (!win) void createWindow(url, userData);
    });
  } catch (err) {
    dialog.showErrorBox(
      'DBStudio could not start',
      err instanceof Error ? err.message : String(err),
    );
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
