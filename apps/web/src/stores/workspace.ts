import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Each feature adds its own tab kind (query, table-data, designer, …) in later phases. */
export type TabKind =
  | 'welcome'
  | 'admin-users'
  | 'admin-settings'
  | 'objects'
  | 'query'
  | 'data'
  | 'designer'
  | 'jobs'
  | 'backups'
  | 'models'
  | 'model'
  | 'monitor'
  | 'automations'
  | 'charts'
  | 'chart'
  | 'dashboard'
  | 'collection'
  | 'redis';

export interface WorkspaceTab {
  id: string;
  kind: TabKind;
  /** An i18n key when `translate` is true, else literal text (e.g. an object name). */
  title: string;
  translate?: boolean;
  /** Feature-specific state needed to restore the tab after reload. */
  state?: Record<string, unknown>;
}

interface WorkspaceState {
  tabs: WorkspaceTab[];
  activeId: string | null;
  /** Opens a tab, or focuses it if a singleton tab of that kind already exists. */
  openTab(tab: Omit<WorkspaceTab, 'id'> & { id?: string }, opts?: { singleton?: boolean }): string;
  closeTab(id: string): void;
  activate(id: string): void;
  /** Merge into a tab's title/state (e.g. the SQL text of a query tab). */
  updateTab(id: string, patch: Partial<Pick<WorkspaceTab, 'title' | 'translate' | 'state'>>): void;
  reset(): void;
}

const WELCOME: WorkspaceTab = {
  id: 'welcome',
  kind: 'welcome',
  title: 'workspace.welcome',
  translate: true,
};

/**
 * Open tabs survive reloads ("workspace restore"). The storage key is per user, set by
 * `bindWorkspaceToUser` after login, so two accounts on one browser keep separate layouts.
 */
export const useWorkspace = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      tabs: [WELCOME],
      activeId: WELCOME.id,
      openTab(tab, opts) {
        const existing = opts?.singleton
          ? get().tabs.find((t) => t.kind === tab.kind)
          : tab.id
            ? get().tabs.find((t) => t.id === tab.id)
            : undefined;
        if (existing) {
          set({ activeId: existing.id });
          return existing.id;
        }
        const id = tab.id ?? `${tab.kind}-${crypto.randomUUID().slice(0, 8)}`;
        set((s) => ({ tabs: [...s.tabs, { ...tab, id }], activeId: id }));
        return id;
      },
      closeTab(id) {
        set((s) => {
          const idx = s.tabs.findIndex((t) => t.id === id);
          if (idx === -1) return s;
          const tabs = s.tabs.filter((t) => t.id !== id);
          let activeId = s.activeId;
          if (activeId === id) activeId = tabs[Math.min(idx, tabs.length - 1)]?.id ?? null;
          return { tabs, activeId };
        });
      },
      activate: (id) => set({ activeId: id }),
      updateTab: (id, patch) =>
        set((s) => ({
          tabs: s.tabs.map((t) =>
            t.id === id
              ? { ...t, ...patch, state: patch.state ? { ...t.state, ...patch.state } : t.state }
              : t,
          ),
        })),
      reset: () => set({ tabs: [WELCOME], activeId: WELCOME.id }),
    }),
    {
      name: 'dbs-workspace:anonymous',
      version: 2,
      skipHydration: true,
      // v1 tabs had no translate flag; all of them used i18n keys.
      migrate: (persisted, version) => {
        const s = persisted as Pick<WorkspaceState, 'tabs' | 'activeId'>;
        if (version < 2) s.tabs = s.tabs.map((t) => ({ ...t, translate: true }));
        return s as WorkspaceState;
      },
    },
  ),
);

export async function bindWorkspaceToUser(userId: string): Promise<void> {
  const name = `dbs-workspace:${userId}`;
  useWorkspace.persist.setOptions({ name });
  // Restore the saved layout if there is one; resetting first would overwrite it.
  if (localStorage.getItem(name)) await useWorkspace.persist.rehydrate();
  else useWorkspace.getState().reset();
}
