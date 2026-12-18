import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Theme = 'light' | 'dark' | 'system';
export type GridDensity = 'compact' | 'normal' | 'comfortable';

interface SettingsState {
  theme: Theme;
  fontSize: number;
  gridDensity: GridDensity;
  nullDisplay: string;
  dateFormat: string;
  setTheme(theme: Theme): void;
  setFontSize(px: number): void;
  setGridDensity(d: GridDensity): void;
  setNullDisplay(v: string): void;
  setDateFormat(v: string): void;
}

/** User preferences, kept in localStorage (key read by index.html before first paint). */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'system',
      fontSize: 13,
      gridDensity: 'normal',
      nullDisplay: '(NULL)',
      dateFormat: 'yyyy-MM-dd HH:mm:ss',
      setTheme: (theme) => set({ theme }),
      setFontSize: (fontSize) => set({ fontSize: Math.min(20, Math.max(10, fontSize)) }),
      setGridDensity: (gridDensity) => set({ gridDensity }),
      setNullDisplay: (nullDisplay) => set({ nullDisplay }),
      setDateFormat: (dateFormat) => set({ dateFormat }),
    }),
    { name: 'dbs-settings', version: 1 },
  ),
);

export function resolveDark(theme: Theme): boolean {
  return (
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  );
}
