import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { useMonitorChange } from './api';

/** SQL preview for a kill or a variable change, then running it once confirmed. */
export function ChangeDialog({
  connectionId,
  what,
  body,
  title,
  production,
  onDone,
  onClose,
}: {
  connectionId: string;
  what: 'kill' | 'variables';
  body: Record<string, unknown>;
  title: string;
  production: boolean;
  onDone(): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const preview = useMonitorChange(connectionId, what);
  const run = useMonitorChange(connectionId, what);
  const { mutate } = preview;
  const key = JSON.stringify(body);
  useEffect(() => {
    mutate(JSON.parse(key) as Record<string, unknown>);
  }, [mutate, key]);
  const warnings = [
    ...(production ? [t('monitor.productionWarning')] : []),
    ...(what === 'variables' ? [t('monitor.variableWarning')] : []),
  ];
  return (
    <SqlPreviewDialog
      title={title}
      statements={preview.data?.statements ?? []}
      warnings={warnings}
      confirmLabel={t('monitor.execute')}
      destructive={what === 'kill'}
      production={production}
      pending={preview.isPending || run.isPending}
      error={preview.error ?? run.error}
      onClose={onClose}
      onConfirm={() =>
        run.mutate({ ...body, execute: true, confirm: true }, { onSuccess: () => onDone() })
      }
    />
  );
}
