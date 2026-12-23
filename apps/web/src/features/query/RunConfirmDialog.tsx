import { useTranslation } from 'react-i18next';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import type { TabRuntime } from './runtime';
import { dismissConfirm } from './runner';

/** The server refused to run destructive / production statements until the user confirms. */
export function RunConfirmDialog({
  tabId,
  confirm,
  production,
}: {
  tabId: string;
  confirm: NonNullable<TabRuntime['confirm']>;
  production: boolean;
}) {
  const { t } = useTranslation();
  const reasons = [...new Set(confirm.items.flatMap((i) => i.reasons))];
  const destructive = reasons.some((r) => r !== 'production');
  return (
    <SqlPreviewDialog
      title={t('query.confirm.title')}
      description={production ? t('query.confirm.productionDescription') : undefined}
      warnings={reasons.map((r) => t(`query.confirm.reason.${r}`))}
      statements={confirm.items.map((i) => i.sql)}
      confirmLabel={t('query.confirm.run')}
      destructive={destructive}
      production={production}
      onClose={() => dismissConfirm(tabId)}
      onConfirm={() => {
        dismissConfirm(tabId);
        confirm.retry();
      }}
    />
  );
}
