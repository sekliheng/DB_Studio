import { create } from 'zustand';
import { EMPTY_PENDING, isDirty, type Pending } from './pending';

const UNDO_LIMIT = 100;

/**
 * Unsaved edits per editing grid (a data tab, or an editable query result). Kept outside the
 * component so switching tabs does not lose them; not persisted across reloads.
 */
interface DataEditsState {
  pending: Record<string, Pending>;
  undo: Record<string, Pending[]>;
  update(key: string, fn: (p: Pending) => Pending): void;
  undoLast(key: string): void;
  discard(key: string): void;
  /** Drop every edit buffer of a tab (its own key and `<key>:…` sub-keys). */
  discardPrefix(key: string): void;
}

export const useDataEdits = create<DataEditsState>((set) => ({
  pending: {},
  undo: {},
  update: (key, fn) =>
    set((s) => {
      const before = s.pending[key] ?? EMPTY_PENDING;
      const after = fn(before);
      if (after === before) return s;
      return {
        pending: { ...s.pending, [key]: after },
        undo: { ...s.undo, [key]: [...(s.undo[key] ?? []), before].slice(-UNDO_LIMIT) },
      };
    }),
  undoLast: (key) =>
    set((s) => {
      const stack = s.undo[key];
      if (!stack?.length) return s;
      return {
        pending: { ...s.pending, [key]: stack.at(-1)! },
        undo: { ...s.undo, [key]: stack.slice(0, -1) },
      };
    }),
  discard: (key) =>
    set((s) => {
      const pending = { ...s.pending };
      const undo = { ...s.undo };
      delete pending[key];
      delete undo[key];
      return { pending, undo };
    }),
  discardPrefix: (key) =>
    set((s) => {
      const keep = (k: string) => k !== key && !k.startsWith(`${key}:`);
      const pick = <T>(o: Record<string, T>) =>
        Object.fromEntries(Object.entries(o).filter(([k]) => keep(k)));
      return { pending: pick(s.pending), undo: pick(s.undo) };
    }),
}));

export const usePending = (key: string): Pending | undefined => useDataEdits((s) => s.pending[key]);

/* ---------- remembered column widths, per table ---------- */

const widthKey = (scope: string) => `dbs-colwidths:${scope}`;

export function loadWidths(scope: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(widthKey(scope)) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

export function saveWidths(scope: string, widths: Record<string, number>): void {
  localStorage.setItem(widthKey(scope), JSON.stringify(widths));
}

/** True when a tab, or an editing grid inside it (`<tab>:…`), has unsaved edits. */
export function tabHasEdits(pending: Record<string, Pending>, tabId: string): boolean {
  return Object.entries(pending).some(
    ([k, p]) => (k === tabId || k.startsWith(`${tabId}:`)) && isDirty(p),
  );
}
