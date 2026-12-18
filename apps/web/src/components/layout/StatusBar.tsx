import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { SocketStatus } from '@/lib/useServerSocket';

export function StatusBar({ socket }: { socket: SocketStatus }) {
  const { t } = useTranslation();
  const live = socket === 'open';
  return (
    <footer
      className="flex h-6 shrink-0 items-center gap-4 border-t bg-panel px-3 text-[11px] text-muted-foreground"
      role="status"
    >
      <span>{t('status.noConnection')}</span>
      <span
        className="ml-auto flex items-center gap-1.5"
        data-testid="server-status"
        data-status={socket}
      >
        <span className={cn('size-1.5 rounded-full', live ? 'bg-emerald-500' : 'bg-amber-500')} />
        {live ? t('status.live') : t('status.offline')}
      </span>
    </footer>
  );
}
