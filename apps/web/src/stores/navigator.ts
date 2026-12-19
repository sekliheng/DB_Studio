import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ObjectPath, ObjectSummary, ObjectType } from '@dbstudio/shared';

export type Selection =
  | { kind: 'connection'; connectionId: string }
  | { kind: 'object'; connectionId: string; object: ObjectSummary }
  | { kind: 'folder'; connectionId: string; path: ObjectPath; type: ObjectType }
  | { kind: 'database'; connectionId: string; path: ObjectPath }
  | null;

interface NavigatorState {
  expanded: Record<string, boolean>;
  /** Connections opened in this browser session. */
  open: Record<string, boolean>;
  selection: Selection;
  selectedNodeId: string | null;
  filter: string;
  /** Which dialog is showing (connection editor, password prompt, …). */
  dialog:
    | { kind: 'connection'; id?: string }
    | { kind: 'password'; id: string }
    | { kind: 'importExport' }
    | { kind: 'share'; id: string }
    | null;
  toggle(nodeId: string, value?: boolean): void;
  setOpen(connectionId: string, open: boolean): void;
  select(nodeId: string, selection: Selection): void;
  setFilter(v: string): void;
  setDialog(d: NavigatorState['dialog']): void;
}

export const useNavigator = create<NavigatorState>()(
  persist(
    (set) => ({
      expanded: {},
      open: {},
      selection: null,
      selectedNodeId: null,
      filter: '',
      dialog: null,
      toggle: (nodeId, value) =>
        set((s) => ({ expanded: { ...s.expanded, [nodeId]: value ?? !s.expanded[nodeId] } })),
      setOpen: (connectionId, open) =>
        set((s) => {
          const expanded = { ...s.expanded };
          if (!open) {
            // Collapse everything below a closed connection.
            for (const k of Object.keys(expanded))
              if (k === `c:${connectionId}` || k.startsWith(`c:${connectionId}/`))
                delete expanded[k];
          }
          return { open: { ...s.open, [connectionId]: open }, expanded };
        }),
      select: (nodeId, selection) => set({ selectedNodeId: nodeId, selection }),
      setFilter: (filter) => set({ filter }),
      setDialog: (dialog) => set({ dialog }),
    }),
    {
      name: 'dbs-navigator',
      version: 1,
      // Only the tree's expansion survives reloads; connections reopen lazily.
      partialize: (s) => ({ expanded: s.expanded }),
    },
  ),
);
