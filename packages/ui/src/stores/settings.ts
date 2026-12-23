import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CommandId, ShortcutMap } from '@/lib/shortcuts';

export type Theme = 'light' | 'dark' | 'system';
export type GridDensity = 'compact' | 'normal' | 'comfortable';

export const DEFAULT_FONT_SIZE = 13;

interface SettingsState {
  theme: Theme;
  fontSize: number;
  gridDensity: GridDensity;
  nullDisplay: string;
  /** One of `DATE_FORMATS`; empty shows dates as the database sends them. */
  dateFormat: string;
  /** Pasting the exact text NULL into a grid cell sets SQL NULL. */
  pasteNullAsNull: boolean;
  /** Changed shortcuts only; every other command keeps its default keys. */
  shortcuts: ShortcutMap;
  setTheme(theme: Theme): void;
  setFontSize(px: number): void;
  setGridDensity(d: GridDensity): void;
  setNullDisplay(v: string): void;
  setDateFormat(v: string): void;
  setPasteNullAsNull(v: boolean): void;
  /** Null goes back to the default. */
  setShortcut(id: CommandId, keys: string[] | null): void;
}

/** User preferences, kept in localStorage (key read by index.html before first paint). */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'system',
      fontSize: DEFAULT_FONT_SIZE,
      gridDensity: 'normal',
      nullDisplay: '(NULL)',
      dateFormat: '',
      pasteNullAsNull: true,
      shortcuts: {},
      setTheme: (theme) => set({ theme }),
      setFontSize: (fontSize) => set({ fontSize: Math.min(20, Math.max(10, fontSize)) }),
      setGridDensity: (gridDensity) => set({ gridDensity }),
      setNullDisplay: (nullDisplay) => set({ nullDisplay }),
      setDateFormat: (dateFormat) => set({ dateFormat }),
      setPasteNullAsNull: (pasteNullAsNull) => set({ pasteNullAsNull }),
      setShortcut: (id, keys) =>
        set((s) => {
          const { [id]: _old, ...rest } = s.shortcuts;
          return { shortcuts: keys ? { ...rest, [id]: keys } : rest };
        }),
    }),
    {
      name: 'dbs-settings',
      version: 2,
      // v1 stored a date format that nothing used yet.
      migrate: (old) => ({ ...(old as SettingsState), dateFormat: '', shortcuts: {} }),
    },
  ),
);

export function resolveDark(theme: Theme): boolean {
  return (
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  );
}
