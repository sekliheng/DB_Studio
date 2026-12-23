import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

/** Production connection markers; see lib/production.ts. */

/** Small "PROD" badge (navigator, tabs). */
export function ProductionBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn('rounded px-1 text-[9px] font-bold', 'bg-amber-400 text-zinc-950', className)}
    >
      {t('navigator.prod')}
    </span>
  );
}

/** Full-width band over a query editor or in a confirmation dialog. */
export function ProductionBar({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn('production-stripes flex h-4 shrink-0 items-center justify-center', className)}
      role="note"
      title={t('query.production')}
    >
      <span className="rounded-sm bg-zinc-950 px-1.5 text-[9px] font-bold tracking-wider text-amber-300">
        {t('common.production')}
      </span>
    </div>
  );
}
