import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Info,
  Loader2,
  Square,
  TriangleAlert,
} from 'lucide-react';
import type { JobDetail, JobStatus } from '@dbstudio/shared';
import { isJobFinished } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { ApiRequestError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { downloadFile, useJob, useJobActions } from './api';

const STATUS_STYLE: Record<JobStatus, string> = {
  queued: 'bg-muted text-muted-foreground',
  running: 'bg-primary/15 text-primary',
  succeeded: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  failed: 'bg-destructive/15 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
  interrupted: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  const { t } = useTranslation();
  return (
    <span
      data-testid="job-status"
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
        STATUS_STYLE[status],
      )}
    >
      {status === 'running' && <Loader2 className="size-3 animate-spin" />}
      {t(`jobs.status.${status}`)}
    </span>
  );
}

const fmt = (n: number) => n.toLocaleString();

/** Live progress of one job: per-table counts, the log, cancel and download. */
export function JobProgress({ jobId }: { jobId: string }) {
  const { t } = useTranslation();
  const job = useJob(jobId);
  const actions = useJobActions();
  const [showInfo, setShowInfo] = useState(true);
  const j: JobDetail | undefined = job.data;
  if (!j) return <ErrorBox error={job.error} />;
  const finished = isJobFinished(j.status);
  const pct = j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : undefined;
  const log = showInfo ? j.log : j.log.filter((l) => l.level !== 'info');
  return (
    <div className="flex h-full min-h-0 flex-col gap-3" data-testid="job-progress">
      <div className="flex items-center gap-3">
        <StatusBadge status={j.status} />
        <span className="truncate text-sm font-medium">{j.title}</span>
        <span className="ml-auto text-xs text-muted-foreground" data-testid="job-counts">
          {t('jobs.rowsDone', { count: j.done, n: fmt(j.done) })}
          {j.failed > 0 && ` · ${t('jobs.rowsFailed', { n: fmt(j.failed) })}`}
        </span>
        {!finished && (
          <Button size="sm" variant="outline" onClick={() => actions.cancel.mutate(j.id)}>
            <Square /> {t('jobs.cancel')}
          </Button>
        )}
        {j.file && (
          <Button size="sm" onClick={() => downloadFile(j.file!)}>
            <Download /> {t('jobs.download', { name: j.file.name })}
          </Button>
        )}
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-muted" aria-hidden>
        <div
          className={cn(
            'h-full bg-primary transition-all',
            pct === undefined && !finished && 'w-1/3 animate-pulse',
            j.status === 'failed' && 'bg-destructive',
          )}
          style={pct !== undefined || finished ? { width: `${finished ? 100 : pct}%` } : undefined}
        />
      </div>
      {j.error && j.status !== 'cancelled' && <ErrorBox error={new ApiRequestError(0, j.error)} />}
      {j.items.length > 0 && (
        <div className="max-h-48 overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                <th className="px-2 py-1 font-normal">{t('jobs.object')}</th>
                <th className="px-2 py-1 font-normal">{t('jobs.state')}</th>
                <th className="px-2 py-1 text-right font-normal">{t('jobs.rows')}</th>
                <th className="px-2 py-1 text-right font-normal">{t('jobs.failed')}</th>
              </tr>
            </thead>
            <tbody>
              {j.items.map((i) => (
                <tr key={i.name} className="border-t" title={i.error}>
                  <td className="px-2 py-1 font-mono">{i.name}</td>
                  <td className="px-2 py-1">{t(`jobs.item.${i.status}`)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{fmt(i.rows)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">
                    {i.failed ? fmt(i.failed) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center gap-2">
        <h4 className="text-xs font-semibold">{t('jobs.log')}</h4>
        <label className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            checked={showInfo}
            onChange={(e) => setShowInfo(e.target.checked)}
          />
          {t('jobs.showInfo')}
        </label>
      </div>
      <ol
        className="min-h-24 flex-1 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px]"
        data-testid="job-log"
      >
        {log.map((l, n) => (
          <li key={n} className="flex gap-2 py-0.5">
            {l.level === 'error' ? (
              <AlertCircle className="mt-0.5 size-3 shrink-0 text-destructive" />
            ) : l.level === 'warn' ? (
              <TriangleAlert className="mt-0.5 size-3 shrink-0 text-amber-600" />
            ) : finished && n === log.length - 1 && j.status === 'succeeded' ? (
              <CheckCircle2 className="mt-0.5 size-3 shrink-0 text-emerald-600" />
            ) : (
              <Info className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
            )}
            <span className="shrink-0 text-muted-foreground">
              {new Date(l.at).toLocaleTimeString()}
            </span>
            <span className="min-w-0">
              <span className="whitespace-pre-wrap break-words">{l.message}</span>
              {l.detail && (
                <span className="block whitespace-pre-wrap break-all text-muted-foreground">
                  {l.detail}
                </span>
              )}
            </span>
          </li>
        ))}
        {!log.length && <li className="text-muted-foreground">{t('jobs.noLog')}</li>}
      </ol>
    </div>
  );
}
