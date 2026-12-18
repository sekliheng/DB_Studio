import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExplainResult } from '@dbstudio/shared';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { api, ApiRequestError } from '@/lib/api';
import { useQueryRuntime } from './runtime';
import type { SessionTarget } from './runner';

/** Explain / Explain Analyze for the statement under the cursor; shows the Plan panel. */
export function useExplain(
  tabId: string,
  target: SessionTarget | undefined,
): { run(sql: string, analyze: boolean): void; dialog: ReactNode } {
  const { t } = useTranslation();
  const update = useQueryRuntime((s) => s.update);
  const [confirm, setConfirm] = useState<{ sql: string } | null>(null);

  const run = (sql: string, analyze: boolean, confirmed = false) => {
    if (!target) return;
    update(tabId, () => ({ panel: 'plan', plan: { loading: true, analyze } }));
    api<{ plan: ExplainResult }>('POST', `/connections/${target.connectionId}/explain`, {
      sql,
      analyze,
      confirmed,
      sessionKey: tabId,
      database: target.database,
      schema: target.schema,
    })
      .then((r) => update(tabId, () => ({ plan: { loading: false, analyze, result: r.plan } })))
      .catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.code === 'CONFIRMATION_REQUIRED') {
          update(tabId, () => ({ plan: undefined, panel: 'messages' }));
          setConfirm({ sql });
          return;
        }
        update(tabId, () => ({ plan: { loading: false, analyze, error } }));
      });
  };

  const dialog = confirm && (
    <SqlPreviewDialog
      title={t('query.explainAnalyze')}
      warnings={[t('query.confirm.analyzeProduction')]}
      statements={[confirm.sql]}
      confirmLabel={t('query.explainAnalyze')}
      destructive
      onClose={() => setConfirm(null)}
      onConfirm={() => {
        setConfirm(null);
        run(confirm.sql, true, true);
      }}
    />
  );
  return { run: (sql, analyze) => run(sql, analyze), dialog };
}
