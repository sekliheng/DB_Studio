import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { SocketStatus } from '@/lib/socket';
import { useNavigator } from '@/stores/navigator';
import { useConnection } from '@/features/connections/api';
import { useJobs } from '@/features/jobs/api';
import { openJobsTab } from '@/features/jobs/actions';
import { ProductionBadge } from '@/components/ProductionMarker';
import { UpdateIndicator } from '@/features/updates/UpdateIndicator';

export function StatusBar({ socket }: { socket: SocketStatus }) {
  const { t } = useTranslation();
  const live = socket === 'open';
  const selection = useNavigator((s) => s.selection);
  const conn = useConnection(selection?.connectionId);
  const jobs = useJobs();
  const running =
    jobs.data?.filter((j) => j.status === 'running' || j.status === 'queued').length ?? 0;
  const where =
    selection?.kind === 'object'
      ? [selection.object.database, selection.object.schema].filter(Boolean).join('.')
      : selection?.kind === 'folder' || selection?.kind === 'database'
        ? [selection.path.database, selection.path.schema].filter(Boolean).join('.')
        : '';
  return (
    <footer
      className="flex h-6 shrink-0 items-center gap-4 border-t bg-panel px-3 text-[11px] text-muted-foreground"
      role="status"
    >
      {conn ? (
        <span className="flex items-center gap-1.5" data-testid="status-connection">
          <span
            className="size-2 rounded-full"
            style={{ background: conn.color ?? 'var(--muted-foreground)' }}
          />
          {conn.name}
          {where && <span>· {where}</span>}
          {conn.isProduction && <ProductionBadge />}
        </span>
      ) : (
        <span>{t('status.noConnection')}</span>
      )}
      <span className="ml-auto" />
      <UpdateIndicator />
      <button
        type="button"
        onClick={openJobsTab}
        className="flex items-center gap-1.5 hover:text-foreground"
        data-testid="status-jobs"
      >
        {running ? t('status.jobsRunning', { count: running }) : t('status.jobs')}
      </button>
      <span className="flex items-center gap-1.5" data-testid="server-status" data-status={socket}>
        <span className={cn('size-1.5 rounded-full', live ? 'bg-emerald-500' : 'bg-amber-500')} />
        {live ? t('status.live') : t('status.offline')}
      </span>
    </footer>
  );
}
