import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { DesignAction, DesignResult } from '@dbstudio/shared';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { useConnection } from '@/features/connections/api';
import { toast } from '@/lib/toast';
import { runDesign } from './api';

interface Preview {
  action: DesignAction;
  plan?: DesignResult;
  error?: unknown;
  pending?: boolean;
}

/**
 * Every designer change goes: build the action -> server returns the SQL -> SQL Preview (with
 * production / destructive warnings) -> execute -> refresh the catalog.
 */
export function useDesign(
  connectionId: string,
  database: string | undefined,
  opts: { title?: string; onDone?(result: DesignResult, action: DesignAction): void } = {},
): { preview(action: DesignAction): Promise<void>; dialog: ReactNode } {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const conn = useConnection(connectionId);
  const [state, setState] = useState<Preview | null>(null);

  const preview = async (action: DesignAction) => {
    setState({ action, pending: true });
    try {
      setState({ action, plan: await runDesign(connectionId, { action, database }) });
    } catch (error) {
      setState({ action, error });
    }
  };

  const execute = async () => {
    if (!state?.plan) return;
    setState({ ...state, pending: true, error: undefined });
    try {
      const result = await runDesign(connectionId, {
        action: state.action,
        database,
        execute: true,
        confirmed: true,
      });
      setState(null);
      toast.success(t('designer.executed', { count: result.executed ?? 0 }));
      await qc.invalidateQueries({ queryKey: ['meta', connectionId] });
      opts.onDone?.(result, state.action);
    } catch (error) {
      setState({ ...state, pending: false, error });
    }
  };

  const plan = state?.plan;
  const warnings = [
    conn?.isProduction && t('designer.productionWarning'),
    conn?.readOnly && t('designer.readOnlyWarning'),
    plan?.destructive && t('designer.destructiveWarning'),
    ...(plan?.warnings ?? []).map((w) => t(`designer.warnings.${w}`, { defaultValue: w })),
  ].filter((w): w is string => Boolean(w));

  const dialog = state && (
    <SqlPreviewDialog
      title={opts.title ?? t('designer.previewTitle')}
      description={t('designer.previewDescription')}
      statements={plan?.statements ?? []}
      warnings={warnings}
      confirmLabel={plan?.destructive ? t('designer.executeDestructive') : t('designer.execute')}
      destructive={plan?.destructive || conn?.isProduction}
      production={conn?.isProduction}
      pending={state.pending}
      error={state.error}
      onConfirm={() => void execute()}
      onClose={() => setState(null)}
    />
  );
  return { preview, dialog };
}
