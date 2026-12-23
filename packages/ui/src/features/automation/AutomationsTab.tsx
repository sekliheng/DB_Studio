import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CalendarClock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { hasRole, type Automation } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { useMe } from '@/features/auth/hooks';
import { JobProgress, StatusBadge } from '@/features/jobs/JobProgress';
import { cn } from '@/lib/utils';
import { useAutomationActions, useAutomationRuns, useAutomations } from './api';
import { AutomationDialog } from './AutomationDialog';

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '—');

/** Saved automations: schedule, last result, run now, and each one's run history. */
export function AutomationsTab() {
  const { t } = useTranslation();
  const list = useAutomations();
  const { data: me } = useMe();
  const canWrite = !!me && hasRole(me.role, 'developer');
  const actions = useAutomationActions();
  const [selectedId, setSelected] = useState<string>();
  const [editing, setEditing] = useState<Automation | 'new'>();
  const [deleting, setDeleting] = useState<Automation>();
  const selected = list.data?.find((a) => a.id === selectedId) ?? list.data?.[0];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <h2 className="text-sm font-semibold">{t('automation.tabTitle')}</h2>
        {canWrite && (
          <Button size="sm" className="ml-auto" onClick={() => setEditing('new')}>
            <Plus /> {t('automation.new')}
          </Button>
        )}
      </div>
      <ErrorBox error={list.error ?? actions.run.error} />
      {list.data && !list.data.length && (
        <p className="p-4 text-sm text-muted-foreground">{t('automation.none')}</p>
      )}
      <div className="max-h-[45%] shrink-0 overflow-auto border-b">
        {!!list.data?.length && (
          <table className="w-full text-xs" aria-label={t('automation.tabTitle')}>
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                {(['name', 'schedule', 'next', 'last', 'status'] as const).map((c) => (
                  <th key={c} className="px-3 py-1.5 font-normal">
                    {t(`automation.col.${c}`)}
                  </th>
                ))}
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((a) => (
                <tr
                  key={a.id}
                  data-testid="automation-row"
                  className={cn(
                    'border-t hover:bg-accent/50',
                    a.id === selected?.id && 'bg-accent/60',
                  )}
                >
                  <td className="px-3 py-1 font-medium">
                    <button type="button" className="text-left" onClick={() => setSelected(a.id)}>
                      {a.name}
                    </button>
                    {a.description && (
                      <span className="ml-2 font-normal text-muted-foreground">
                        {a.description}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1">
                    {a.schedule ? (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <CalendarClock className="size-3.5" /> {a.schedule.cron}
                      </span>
                    ) : (
                      t('automation.manual')
                    )}
                    {!a.enabled && (
                      <span className="ml-1 text-muted-foreground">{t('automation.off')}</span>
                    )}
                  </td>
                  <td className="px-3 py-1">{when(a.nextRunAt)}</td>
                  <td className="px-3 py-1">{when(a.lastRunAt)}</td>
                  <td className="px-3 py-1">
                    {a.lastStatus && <StatusBadge status={a.lastStatus} />}
                    {a.notifyError && (
                      <span title={a.notifyError}>
                        <AlertTriangle
                          className="ml-1 inline size-3.5 text-amber-600"
                          aria-label={a.notifyError}
                        />
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1 text-right">
                    {canWrite && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={actions.run.isPending}
                        onClick={() =>
                          actions.run.mutate(a.id, { onSuccess: () => setSelected(a.id) })
                        }
                      >
                        <Play /> {t('automation.runNow')}
                      </Button>
                    )}
                    {canWrite && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('automation.edit', { name: a.name })}
                        onClick={() => setEditing(a)}
                      >
                        <Pencil />
                      </Button>
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('automation.delete', { name: a.name })}
                      onClick={() => setDeleting(a)}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {selected && <Runs key={selected.id} automation={selected} />}
      {editing && (
        <AutomationDialog
          automation={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={t('automation.deleteTitle')}
          confirmLabel={t('common.delete')}
          destructive
          pending={actions.remove.isPending}
          error={actions.remove.error}
          onClose={() => setDeleting(undefined)}
          onConfirm={() =>
            actions.remove.mutate(deleting.id, { onSuccess: () => setDeleting(undefined) })
          }
        >
          <p>{t('automation.deleteConfirm', { name: deleting.name })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Runs({ automation }: { automation: Automation }) {
  const { t } = useTranslation();
  const runs = useAutomationRuns(automation.id);
  const [picked, setPicked] = useState<string>();
  const current = picked ?? runs.data?.[0]?.id;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[18rem_1fr]">
      <div className="flex min-h-0 flex-col border-r">
        <h3 className="px-3 py-1.5 text-xs font-semibold">
          {t('automation.history', { name: automation.name })}
        </h3>
        <ErrorBox error={runs.error} />
        <ul className="min-h-0 flex-1 overflow-auto text-xs">
          {runs.data?.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                data-testid="automation-run"
                className={cn(
                  'flex w-full items-center justify-between px-3 py-1 hover:bg-accent/60',
                  current === r.id && 'bg-accent',
                )}
                onClick={() => setPicked(r.id)}
              >
                {new Date(r.createdAt).toLocaleString()} <StatusBadge status={r.status} />
              </button>
            </li>
          ))}
          {runs.data && !runs.data.length && (
            <li className="px-3 py-1 text-muted-foreground">{t('automation.noRuns')}</li>
          )}
        </ul>
      </div>
      <section className="min-h-0 overflow-auto p-3">
        {current && <JobProgress key={current} jobId={current} />}
      </section>
    </div>
  );
}
