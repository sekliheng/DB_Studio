import { create } from 'zustand';
import type { ObjectType } from '@dbstudio/shared';

export type DesignerKind =
  'table' | 'view' | 'routine' | 'trigger' | 'event' | 'sequence' | 'index' | 'user';

/** Persisted in the workspace tab so a designer reopens after reload. */
export interface DesignerState {
  designer: DesignerKind;
  connectionId: string;
  database?: string;
  schema?: string;
  /** Existing object; undefined while designing a new one. */
  name?: string;
  objectType?: ObjectType;
  /** Trigger table, or the table an index is created on. */
  parent?: string;
  signature?: string;
  /** MySQL account host. */
  host?: string;
}

/** Designer tabs with unsaved changes (TabBar asks before closing them). */
export const useDesignerDirty = create<{
  dirty: Record<string, boolean>;
  set(tabId: string, dirty: boolean): void;
}>()((set) => ({
  dirty: {},
  set: (tabId, dirty) =>
    set((s) => (Boolean(s.dirty[tabId]) === dirty ? s : { dirty: { ...s.dirty, [tabId]: dirty } })),
}));
