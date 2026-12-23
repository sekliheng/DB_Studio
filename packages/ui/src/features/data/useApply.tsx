import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CellValue, RowChange, TableTarget } from '@dbstudio/shared';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { toast } from '@/lib/toast';
import { useConnection } from '@/features/connections/api';
import { applyChanges } from './api';
import { isDirty, toChanges } from './pending';
import { useDataEdits } from './store';

export interface EditTarget {
  connectionId: string;
  table: TableTarget;
  sessionKey: string;
  /** Row identity columns; undefined = not editable. */
  keyColumns?: string[];
}

interface PreviewState {
  changes: RowChange[];
  statements: string[];
  error?: unknown;
  pending?: boolean;
}

/**
 * Apply flow for an editing grid: build changes -> server builds the SQL -> SQL Preview
 * (with production / delete warnings) -> apply in one transaction -> reload.
 */
export function useApply(
  editKey: string,
  target: EditTarget,
  baseRows: CellValue[][],
  resultNames: string[],
  onApplied: () => void,
): { start(): Promise<void>; dialog: ReactNode } {
  const { t } = useTranslation();
  const conn = useConnection(target.connectionId);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  const start = async () => {
    const pending = useDataEdits.getState().pending[editKey];
    if (!isDirty(pending) || !target.keyColumns) return;
    const changes = toChanges(pending!, baseRows, resultNames, target.keyColumns);
    try {
      const r = await applyChanges(target.connectionId, {
        table: target.table,
        changes,
        sessionKey: target.sessionKey,
        preview: true,
      });
      setPreview({ changes, statements: r.statements });
    } catch (e) {
      setPreview({ changes, statements: [], error: e });
    }
  };

  const confirm = async () => {
    if (!preview) return;
    setPreview({ ...preview, pending: true, error: undefined });
    try {
      const r = await applyChanges(target.connectionId, {
        table: target.table,
        changes: preview.changes,
        sessionKey: target.sessionKey,
        confirmed: true,
      });
      useDataEdits.getState().discard(editKey);
      setPreview(null);
      toast.success(t('data.applied', { count: r.affected?.reduce((a, b) => a + b, 0) ?? 0 }));
      onApplied();
    } catch (e) {
      setPreview({ ...preview, pending: false, error: e });
    }
  };

  const deletes = preview?.changes.filter((c) => c.kind === 'delete').length ?? 0;
  const warnings = [
    conn?.isProduction && t('data.productionWarning'),
    deletes > 0 && t('data.deleteWarning', { count: deletes }),
  ].filter((w): w is string => Boolean(w));

  const dialog = preview && (
    <SqlPreviewDialog
      title={t('data.applyTitle')}
      description={t('data.applyDescription')}
      statements={preview.statements}
      warnings={warnings}
      confirmLabel={t('data.apply')}
      destructive={deletes > 0 || conn?.isProduction}
      production={conn?.isProduction}
      pending={preview.pending}
      error={preview.error}
      onConfirm={() => void confirm()}
      onClose={() => setPreview(null)}
    />
  );
  return { start, dialog };
}
