import { create } from 'zustand';
import type { UpdateSettings, UpdateSnapshot, WhatsNew } from '@treedb/shared';

/** `window.treedb.updates` from the desktop shell's preload script. */
export interface UpdatesBridge {
  get(): Promise<UpdateSnapshot>;
  check(): Promise<void>;
  download(): Promise<void>;
  cancel(): Promise<void>;
  install(): Promise<void>;
  skip(version: string): Promise<void>;
  later(): Promise<void>;
  openDownloadPage(): Promise<void>;
  setSettings(patch: Partial<UpdateSettings>): Promise<UpdateSnapshot>;
  whatsNew(): Promise<WhatsNew | null>;
  whatsNewSeen(): Promise<void>;
  onStatus(cb: (snapshot: UpdateSnapshot) => void): () => void;
  onShow(cb: () => void): () => void;
}

export function updatesBridge(): UpdatesBridge | undefined {
  return (window as unknown as { treedb?: { updates?: UpdatesBridge } }).treedb?.updates;
}

interface UpdatesState {
  snapshot?: UpdateSnapshot;
  /** The update dialog is open (the user asked, or a check found something). */
  open: boolean;
  whatsNew?: WhatsNew;
  setOpen(open: boolean): void;
}

export const useUpdates = create<UpdatesState>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Follow the updater's state; returns the cleanup. Runs once in the app shell. */
export function connectUpdates(bridge: UpdatesBridge | undefined = updatesBridge()): () => void {
  if (!bridge) return () => undefined;
  const apply = (snapshot: UpdateSnapshot) => {
    const s = snapshot.state;
    // A manual check always shows its result; an automatic one only when it found something.
    const show =
      (s.kind === 'available' ||
        s.kind === 'checking' ||
        s.kind === 'none' ||
        s.kind === 'error') &&
      (s.kind === 'available' || s.manual);
    useUpdates.setState((prev) => ({ snapshot, open: prev.open || show }));
  };
  void bridge.get().then(apply);
  void bridge.whatsNew().then((w) => w && useUpdates.setState({ whatsNew: w }));
  const offStatus = bridge.onStatus(apply);
  const offShow = bridge.onShow(() => useUpdates.setState({ open: true }));
  return () => {
    offStatus();
    offShow();
  };
}
