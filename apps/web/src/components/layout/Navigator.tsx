import { useTranslation } from 'react-i18next';
import { Plug, Search } from 'lucide-react';

/** Left object tree. Phase 1 fills it with connections and lazy-loaded objects. */
export function Navigator() {
  const { t } = useTranslation();
  return (
    <aside className="flex h-full flex-col bg-panel" aria-label={t('navigator.title')}>
      <div className="flex h-9 items-center border-b px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t('navigator.title')}
      </div>
      <div className="border-b p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            aria-label={t('navigator.filter')}
            placeholder={t('navigator.filter')}
            className="h-7 w-full rounded-md border border-input bg-background pl-7 pr-2 text-xs placeholder:text-muted-foreground"
          />
        </div>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <Plug className="size-8 text-muted-foreground/50" strokeWidth={1.4} />
        <div className="text-sm font-medium">{t('navigator.empty')}</div>
        <div className="text-xs text-muted-foreground">{t('navigator.emptyHint')}</div>
      </div>
    </aside>
  );
}
