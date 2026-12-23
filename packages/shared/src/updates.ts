/**
 * App updates: the state the desktop shell's updater (apps/desktop/src/updater.ts) sends to the
 * page through the preload bridge (`window.treedb.updates`).
 */

export interface UpdateSettings {
  /** Look for updates 10 s after start and every 6 hours. */
  autoCheck: boolean;
  /** Download a found update without asking (it still installs only on restart or quit). */
  autoDownload: boolean;
  /** Offer GitHub pre-releases too. */
  includeBeta: boolean;
  /** Versions the user chose to skip; automatic checks do not offer them. */
  skipped: string[];
  /** ISO time of the last check that reached GitHub. */
  lastChecked?: string;
}

export type UpdateState =
  | { kind: 'idle' }
  /** `manual`: the user asked (menu or Check now), so the result is always shown. */
  | { kind: 'checking'; manual: boolean }
  | { kind: 'none'; manual: boolean; version: string }
  | {
      kind: 'available';
      manual: boolean;
      version: string;
      current: string;
      /** Release notes as HTML from GitHub (sanitized before display). */
      notes?: string;
      date?: string;
      /** False: this build cannot install updates itself (unsigned macOS); open `url` instead. */
      canInstall: boolean;
      url: string;
    }
  | {
      kind: 'downloading';
      version: string;
      percent: number;
      transferred: number;
      total: number;
      bytesPerSecond: number;
    }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; manual: boolean; stage: 'check' | 'download' | 'install'; message: string };

export interface UpdateSnapshot {
  state: UpdateState;
  settings: UpdateSettings;
  /** The running version. */
  current: string;
  canInstall: boolean;
}

export interface WhatsNew {
  version: string;
  notes?: string;
}
