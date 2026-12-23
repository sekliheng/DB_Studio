import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { JobSummary } from '@treedb/shared';
import { isDirty } from '@/features/data/pending';
import { useDataEdits } from '@/features/data/store';
import { useDesignerDirty } from '@/features/designers/state';
import { jobKeys } from '@/features/jobs/api';
import { useQueryRuntime } from '@/features/query/runtime';
import { useWorkspace } from '@/stores/workspace';

/**
 * Work a restart would interrupt or lose: running queries, open transactions, unsaved grid edits
 * and designer changes, running jobs, and query tabs never saved as queries (their text comes back
 * with the tabs, but is not saved anywhere else). One readable line each.
 */
export function useUnsavedWork(): () => string[] {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return () => {
    const runtime = Object.values(useQueryRuntime.getState().tabs);
    const running = runtime.filter((r) => r.runId).length;
    const transactions = runtime.filter((r) => r.inTransaction).length;
    const edits = Object.values(useDataEdits.getState().pending).filter(isDirty).length;
    const designers = Object.values(useDesignerDirty.getState().dirty).filter(Boolean).length;
    const jobs = (qc.getQueryData<JobSummary[]>(jobKeys.all) ?? []).filter(
      (j) => j.status === 'running' || j.status === 'queued',
    ).length;
    const unsavedQueries = useWorkspace
      .getState()
      .tabs.filter(
        (tab) =>
          tab.kind === 'query' &&
          !tab.state?.savedQueryId &&
          String(tab.state?.sql ?? '').trim() !== '',
      ).length;
    const lines: [number, string][] = [
      [running, 'updates.busy.running'],
      [transactions, 'updates.busy.transactions'],
      [edits, 'updates.busy.edits'],
      [designers, 'updates.busy.designers'],
      [jobs, 'updates.busy.jobs'],
      [unsavedQueries, 'updates.busy.queries'],
    ];
    return lines.filter(([n]) => n > 0).map(([count, key]) => t(key, { count }));
  };
}
