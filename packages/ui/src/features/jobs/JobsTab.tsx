import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArchiveRestore,
  ArrowLeftRight,
  DatabaseBackup,
  Download,
  GitCompareArrows,
  Network,
  Rows3,
  FileDown,
  FileUp,
  Pencil,
  Play,
  Square,
  Trash2,
  Sparkles,
  CalendarClock,
} from 'lucide-react';
import { isJobFinished, type JobKind, type JobProfile } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { ApiRequestError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { downloadFile, useJobActions, useJobs, useProfileMutations, useProfiles } from './api';
import { openWizard } from './actions';
import { ItemSharing } from '@/features/sharing/ItemSharing';
import { JobProgress, StatusBadge } from './JobProgress';

const KIND_ICON: Record<JobKind, typeof FileDown> = {
  export: FileDown,
  import: FileUp,
  transfer: ArrowLeftRight,
  structureSync: GitCompareArrows,
  dataSync: Rows3,
  backup: DatabaseBackup,
  restore: ArchiveRestore,
  modelSync: Network,
  generate: Sparkles,
  automation: CalendarClock,
  mongoExport: FileDown,
  mongoImport: FileUp,
};
/** Kinds started from their own dialogs: no wizard to open a profile in. */
const NO_WIZARD = ['automation', 'mongoExport', 'mongoImport'] as const;
type WizardKind = Exclude<JobKind, (typeof NO_WIZARD)[number]>;
const hasWizard = (k: JobKind): k is WizardKind => !(NO_WIZARD as readonly JobKind[]).includes(k);

/** Background jobs with live progress and logs, and the saved wizard profiles. */
export function JobsTab() {
  const { t } = useTranslation();
  const jobs = useJobs();
  const actions = useJobActions();
  const [selected, setSelected] = useState<string>();
  const current = selected ?? jobs.data?.[0]?.id;
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(18rem,26rem)_1fr]">
      <aside className="flex min-h-0 flex-col border-r">
        <div className="flex items-center gap-1 border-b px-2 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => openWizard({ kind: 'import' })}>
            <FileUp /> {t('jobs.importTitle')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => openWizard({ kind: 'export' })}>
            <FileDown /> {t('jobs.exportTitle')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => openWizard({ kind: 'transfer' })}>
            <ArrowLeftRight /> {t('jobs.transferTitle')}
          </Button>
        </div>
        <ErrorBox error={jobs.error} className="m-2" />
        <ul className="min-h-0 flex-1 overflow-auto" aria-label={t('jobs.list')}>
          {jobs.data?.map((j) => {
            const Icon = KIND_ICON[j.kind];
            return (
              <li key={j.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelected(j.id)}
                  onKeyDown={(e) => e.key === 'Enter' && setSelected(j.id)}
                  className={cn(
                    'group flex items-center gap-2 border-b px-3 py-2 text-left text-xs hover:bg-accent/60',
                    current === j.id && 'bg-accent',
                  )}
                  data-testid="job-row"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{j.title}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {new Date(j.createdAt).toLocaleString()} ·{' '}
                      {t('jobs.rowsDone', { count: j.done, n: j.done.toLocaleString() })}
                    </span>
                  </span>
                  <StatusBadge status={j.status} />
                  {j.file && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('jobs.download', { name: j.file.name })}
                      onClick={(e) => (e.stopPropagation(), downloadFile(j.file!))}
                    >
                      <Download />
                    </Button>
                  )}
                  {isJobFinished(j.status) ? (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('common.delete')}
                      onClick={(e) => (e.stopPropagation(), actions.remove.mutate(j.id))}
                    >
                      <Trash2 />
                    </Button>
                  ) : (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('jobs.cancel')}
                      onClick={(e) => (e.stopPropagation(), actions.cancel.mutate(j.id))}
                    >
                      <Square />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
          {jobs.data && !jobs.data.length && (
            <li className="p-3 text-xs text-muted-foreground">{t('jobs.none')}</li>
          )}
        </ul>
        <Profiles />
      </aside>
      <section className="min-h-0 p-4">
        {current ? (
          <JobProgress key={current} jobId={current} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('jobs.pick')}</p>
        )}
      </section>
    </div>
  );
}

function Profiles() {
  const { t } = useTranslation();
  const profiles = useProfiles();
  const m = useProfileMutations();
  const [confirm, setConfirm] = useState<{ profile: JobProfile; error: ApiRequestError }>();
  const run = (profile: JobProfile, confirmRun = false) =>
    m.run.mutate(
      { id: profile.id, confirm: confirmRun },
      {
        onSuccess: (job) => toast.success(t('jobs.started', { title: job.title })),
        onError: (e) => {
          if (e instanceof ApiRequestError && e.code === 'CONFIRMATION_REQUIRED')
            setConfirm({ profile, error: e });
          else toast.error(e instanceof Error ? e.message : String(e));
        },
      },
    );
  if (!profiles.data?.length) return null;
  return (
    <div className="max-h-64 shrink-0 overflow-auto border-t">
      <h3 className="px-3 pb-1 pt-2 text-xs font-semibold">{t('jobs.profiles')}</h3>
      <ul aria-label={t('jobs.profiles')}>
        {profiles.data.map((p) => {
          const { kind } = p;
          const Icon = KIND_ICON[kind];
          return (
            <li
              key={p.id}
              className="flex items-center gap-2 px-3 py-1 text-xs hover:bg-accent/60"
              data-testid="profile-row"
            >
              <Icon className="size-3.5 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <ItemSharing kind="profile" item={p} />
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('jobs.runProfile', { name: p.name })}
                onClick={() => run(p)}
              >
                <Play />
              </Button>
              {p.mine && (
                <>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('jobs.editProfile', { name: p.name })}
                    onClick={() => hasWizard(kind) && openWizard({ kind, profile: p })}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('common.delete')}
                    onClick={() => m.remove.mutate(p.id)}
                  >
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {confirm && (
        <ConfirmDialog
          title={t('jobs.confirmTitle')}
          confirmLabel={t('jobs.runAnyway')}
          destructive
          onConfirm={() => {
            run(confirm.profile, true);
            setConfirm(undefined);
          }}
          onClose={() => setConfirm(undefined)}
        >
          <p>{t('jobs.confirmProfile', { name: confirm.profile.name })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
