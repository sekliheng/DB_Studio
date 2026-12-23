import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { app, ipcMain, net, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import log from 'electron-log/main';
import { autoUpdater, CancellationToken, type UpdateInfo } from 'electron-updater';
import type { UpdateSettings, UpdateSnapshot, UpdateState, WhatsNew } from '@treedb/shared';
import {
  compareVersions,
  decideOffer,
  isOfflineError,
  isValidVersion,
  LATEST_RELEASE_URL,
  normalizeSettings,
  notesFromAtom,
  RELEASES_FEED_URL,
  releaseUrl,
} from './update-logic.js';

/**
 * Updates from the GitHub releases of sekliheng/TreeDB (electron-updater, `publish` in
 * electron-builder.yml): checked 10 s after start and every 6 hours, downloaded only when the user
 * says so (or chose automatic downloads), installed on restart or quit. electron-updater checks
 * the sha512 of every download against the release's latest*.yml. The feed URL is fixed at build
 * time: no setting or remote content can change it, and the check sends no user data.
 *
 * macOS installs updates only into a Developer ID signed app (Squirrel.Mac); an unsigned build
 * only says that a new version exists and opens its download page.
 */

const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 6 * 3600_000;

interface StoredFile extends UpdateSettings {
  /** Version that ran last (for "What's new" after an update). */
  lastVersion?: string;
  /** Notes of the downloaded update, shown once after it is installed. */
  whatsNew?: WhatsNew;
}

interface Options {
  userData: string;
  appRoot: string;
  window: () => BrowserWindow | null;
  trusted: (e: IpcMainInvokeEvent) => boolean;
  /** The data folder existed before this start (an update from a version without this file). */
  existingInstall: boolean;
}

const execFileP = promisify(execFile);

/** macOS: only a Developer ID signed app can install updates (ad-hoc and unsigned cannot). */
async function macCanInstall(): Promise<boolean> {
  const bundle = resolve(app.getPath('exe'), '../../..');
  try {
    const { stderr } = await execFileP('codesign', ['-dv', '--verbose=2', bundle]);
    return /Authority=Developer ID Application/.test(stderr);
  } catch {
    return false;
  }
}

function notesHtml(info: UpdateInfo): string | undefined {
  const n = info.releaseNotes;
  if (!n) return undefined;
  return typeof n === 'string' ? n : n.map((r) => r.note ?? '').join('\n');
}

export function setupUpdater(opts: Options): { checkNow: () => void } {
  const file = join(opts.userData, 'updates.json');
  const current = app.getVersion();
  let stored: StoredFile = (() => {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      return {
        ...(raw as Partial<StoredFile>),
        ...normalizeSettings(raw),
      } as StoredFile;
    } catch {
      return normalizeSettings(undefined);
    }
  })();
  const save = () => {
    try {
      writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`);
    } catch (err) {
      log.warn('updates: cannot save settings', err);
    }
  };
  const settings = (): UpdateSettings => normalizeSettings(stored);

  // "What's new" once after the version went up (by an update or a manual install).
  let whatsNew: WhatsNew | undefined;
  const prev = stored.lastVersion;
  if (
    (prev && isValidVersion(prev) && compareVersions(current, prev) > 0) ||
    (!prev && opts.existingInstall)
  )
    whatsNew = {
      version: current,
      notes: stored.whatsNew?.version === current ? stored.whatsNew.notes : undefined,
    };
  stored = { ...stored, lastVersion: current, whatsNew: undefined };
  save();

  log.transports.file.level = 'info';
  autoUpdater.logger = log;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = settings().includeBeta;
  autoUpdater.fullChangelog = false;
  // Development: a dev-app-update.yml in the staged app points at a local test server. Packaged
  // builds always use the GitHub feed from their app-update.yml.
  if (!app.isPackaged && existsSync(join(opts.appRoot, 'dev-app-update.yml')))
    autoUpdater.forceDevUpdateConfig = true;

  let canInstall = process.platform === 'win32' && app.isPackaged;
  // End-to-end tests of development builds: walk through the download without installing.
  const devForce = !app.isPackaged && process.env.TREEDB_UPDATER_FORCE_INSTALL === '1';
  if (devForce) {
    canInstall = true;
    autoUpdater.autoInstallOnAppQuit = false;
  } else if (process.platform === 'darwin' && app.isPackaged)
    void macCanInstall().then((ok) => {
      canInstall = ok;
      log.info(
        `updates: macOS ${ok ? 'installs updates' : 'notifies only (not Developer ID signed)'}`,
      );
    });

  let state: UpdateState = { kind: 'idle' };
  let token: CancellationToken | undefined;
  let lastInfo: UpdateInfo | undefined;

  const snapshot = (): UpdateSnapshot => ({ state, settings: settings(), current, canInstall });
  const set = (next: UpdateState) => {
    state = next;
    opts.window()?.webContents.send('treedb:updates:status', snapshot());
  };

  const available = (info: UpdateInfo, manual: boolean): UpdateState => ({
    kind: 'available',
    manual,
    version: info.version,
    current,
    notes: notesHtml(info),
    date: info.releaseDate,
    canInstall,
    url: releaseUrl(info.version),
  });

  async function check(manual: boolean): Promise<void> {
    if (state.kind === 'checking' || state.kind === 'downloading' || state.kind === 'downloaded') {
      if (manual) set({ ...state });
      return;
    }
    set({ kind: 'checking', manual });
    try {
      autoUpdater.allowPrerelease = settings().includeBeta;
      const result = await autoUpdater.checkForUpdates();
      if (!result) {
        set(
          manual
            ? {
                kind: 'error',
                manual,
                stage: 'check',
                message: 'Updates work in the installed app only.',
              }
            : { kind: 'idle' },
        );
        return;
      }
      stored = { ...stored, lastChecked: new Date().toISOString() };
      save();
      const info = result.updateInfo;
      const decision = decideOffer(current, info.version, settings(), manual);
      log.info(`updates: latest ${info.version}, current ${current}: ${decision}`);
      if (decision !== 'offer') {
        set(manual ? { kind: 'none', manual, version: current } : { kind: 'idle' });
        return;
      }
      lastInfo = info;
      set(available(info, manual));
      if (settings().autoDownload && canInstall) void download();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn('updates: check failed', message);
      // Offline: try again at the next check, without bothering anyone.
      if (!manual && isOfflineError(message)) set({ kind: 'idle' });
      else set({ kind: 'error', manual, stage: 'check', message: readable(message) });
    }
  }

  async function download(): Promise<void> {
    if (!lastInfo || state.kind === 'downloading' || state.kind === 'downloaded') return;
    if (!canInstall) {
      void shell.openExternal(releaseUrl(lastInfo.version));
      return;
    }
    const info = lastInfo;
    token = new CancellationToken();
    set({
      kind: 'downloading',
      version: info.version,
      percent: 0,
      transferred: 0,
      total: 0,
      bytesPerSecond: 0,
    });
    try {
      await autoUpdater.downloadUpdate(token);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (token.cancelled) {
        log.info('updates: download cancelled');
        set(available(info, true));
      } else {
        log.error('updates: download failed', message);
        set({ kind: 'error', manual: true, stage: 'download', message: readable(message) });
      }
    } finally {
      token = undefined;
    }
  }

  autoUpdater.on('download-progress', (p) => {
    if (state.kind !== 'downloading') return;
    set({
      kind: 'downloading',
      version: state.version,
      percent: p.percent,
      transferred: p.transferred,
      total: p.total,
      bytesPerSecond: p.bytesPerSecond,
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    stored = { ...stored, whatsNew: { version: info.version, notes: notesHtml(info) } };
    save();
    set({ kind: 'downloaded', version: info.version });
  });

  function install(): void {
    if (state.kind !== 'downloaded') return;
    log.info(`updates: restarting to install ${state.version}`);
    try {
      autoUpdater.quitAndInstall(false, true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error('updates: install failed', message);
      set({ kind: 'error', manual: true, stage: 'install', message: readable(message) });
    }
  }
  autoUpdater.on('error', (err) => {
    // Errors during install (e.g. Squirrel.Mac refusing an unsigned app) arrive here.
    if (state.kind === 'downloaded')
      set({ kind: 'error', manual: true, stage: 'install', message: readable(err.message) });
  });

  async function loadWhatsNew(): Promise<WhatsNew | null> {
    if (!whatsNew) return null;
    if (whatsNew.notes === undefined) {
      try {
        const res = await net.fetch(RELEASES_FEED_URL);
        if (res.ok) whatsNew = { ...whatsNew, notes: notesFromAtom(await res.text(), current) };
      } catch (err) {
        log.info('updates: no release notes for this version', err);
      }
    }
    return whatsNew;
  }

  // IPC for the preload bridge (window.treedb.updates); only the local server's page may call.
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
    ipcMain.handle(`treedb:updates:${channel}`, (e, ...args) =>
      opts.trusted(e) ? fn(...args) : undefined,
    );
  handle('get', () => snapshot());
  handle('check', () => check(true));
  handle('download', () => download());
  handle('cancel', () => token?.cancel());
  handle('install', () => install());
  handle('skip', (version) => {
    if (typeof version !== 'string' || !isValidVersion(version)) return;
    stored = { ...stored, skipped: [...settings().skipped, version] };
    save();
    set({ kind: 'idle' });
  });
  handle('later', () => {
    if (state.kind === 'available' || state.kind === 'none' || state.kind === 'error')
      set({ kind: 'idle' });
  });
  handle('open-page', () =>
    shell.openExternal(
      state.kind === 'available' || state.kind === 'downloaded'
        ? releaseUrl(state.version)
        : LATEST_RELEASE_URL,
    ),
  );
  handle('set-settings', (patch) => {
    stored = { ...stored, ...normalizeSettings(patch, settings()) };
    save();
    autoUpdater.allowPrerelease = settings().includeBeta;
    set({ ...state });
    return snapshot();
  });
  handle('whats-new', () => loadWhatsNew());
  handle('whats-new-done', () => {
    whatsNew = undefined;
  });

  const tick = () => {
    if (settings().autoCheck) void check(false);
  };
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();

  return {
    /** Help › Check for Updates… : show the dialog, then check. */
    checkNow: () => {
      opts.window()?.webContents.send('treedb:updates:show');
      void check(true);
    },
  };
}

/** One readable line for the dialog; details stay in the log file. */
function readable(message: string): string {
  if (isOfflineError(message))
    return 'TreeDB could not reach GitHub. Check the internet connection.';
  if (/sha512|checksum/i.test(message)) return 'The download was damaged (checksum mismatch).';
  if (/404/.test(message)) return 'The update files were not found on GitHub.';
  if (/code signature|not signed|Could not get code signature/i.test(message))
    return 'macOS refused the update because this build is not signed.';
  const first = message.split('\n')[0]!.trim();
  return first.length > 200 ? `${first.slice(0, 200)}…` : first;
}
