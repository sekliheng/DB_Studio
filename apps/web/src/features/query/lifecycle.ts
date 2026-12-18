import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import { closeTabSession } from './runner';

let watching = false;

/** When a query tab closes, free its server session (an open transaction is rolled back). */
export function watchQueryTabs(): void {
  if (watching) return;
  watching = true;
  let prev: WorkspaceTab[] = useWorkspace.getState().tabs;
  useWorkspace.subscribe((s) => {
    if (s.tabs === prev) return;
    const ids = new Set(s.tabs.map((t) => t.id));
    for (const t of prev) {
      const conn = t.state?.connectionId;
      if (t.kind === 'query' && !ids.has(t.id) && typeof conn === 'string')
        closeTabSession(t.id, conn);
    }
    prev = s.tabs;
  });
}
