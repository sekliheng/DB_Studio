import { useTranslation } from 'react-i18next';

/** Right pane: object properties and DDL preview (Phase 1). */
export function InfoPane() {
  const { t } = useTranslation();
  return (
    <aside className="flex h-full flex-col bg-panel" aria-label={t('infoPane.title')}>
      <div className="flex h-9 items-center border-b px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t('infoPane.title')}
      </div>
      <div className="p-4 text-xs text-muted-foreground">{t('infoPane.empty')}</div>
    </aside>
  );
}
