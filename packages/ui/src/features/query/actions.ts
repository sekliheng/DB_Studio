import type { BuilderQuery } from '@dbstudio/shared';
import i18n from '@/i18n';
import { useWorkspace } from '@/stores/workspace';

export interface QueryTabState {
  connectionId?: string;
  database?: string;
  schema?: string;
  sql: string;
  savedQueryId?: string;
  /** Side panel: history, saved queries, snippets or the AI assistant. */
  side?: 'history' | 'saved' | 'snippets' | 'ai' | null;
  /** Visual query builder shown above the editor, and its query. */
  builderOpen?: boolean;
  builder?: BuilderQuery;
  [key: string]: unknown;
}

let counter = 0;

/** Open a new SQL editor tab (or focus the one already editing this saved query). */
export function openQueryTab(init: Partial<QueryTabState> & { title?: string } = {}): string {
  const ws = useWorkspace.getState();
  if (init.savedQueryId) {
    const existing = ws.tabs.find(
      (t) => t.kind === 'query' && t.state?.savedQueryId === init.savedQueryId,
    );
    if (existing) {
      ws.activate(existing.id);
      return existing.id;
    }
  }
  const { title, ...state } = init;
  return ws.openTab({
    kind: 'query',
    title: title ?? i18n.t('query.untitled', { n: ++counter }),
    state: { sql: '', ...state },
  });
}
