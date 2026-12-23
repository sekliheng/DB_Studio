import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import { useDataEdits } from '@/features/data/store';
import { clearAi } from '@/features/ai/store';
import { closeTabSession } from './runner';

/** Tab kinds that own a server session keyed by the tab id. */
const SESSION_TABS = new Set(['query', 'data']);

let watching = false;

/**
 * When a query or data tab closes, free its server session (an open transaction is rolled back)
 * and drop its unsaved grid edits.
 */
export function watchSessionTabs(): void {
  if (watching) return;
  watching = true;
  let prev: WorkspaceTab[] = useWorkspace.getState().tabs;
  useWorkspace.subscribe((s) => {
    if (s.tabs === prev) return;
    const ids = new Set(s.tabs.map((t) => t.id));
    for (const t of prev) {
      const conn = t.state?.connectionId;
      if (!SESSION_TABS.has(t.kind) || ids.has(t.id)) continue;
      clearAi(t.id);
      if (typeof conn === 'string') {
        closeTabSession(t.id, conn);
        // Editable query results apply on a session of their own.
        if (t.kind === 'query') closeTabSession(`${t.id}:edit`, conn);
      }
      useDataEdits.getState().discardPrefix(t.id);
    }
    prev = s.tabs;
  });
}
