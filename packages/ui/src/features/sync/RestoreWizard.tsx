import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  restoreSpecSchema,
  type JobSpec,
  type RestoreSpec,
  type SyncObjectRef,
} from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox } from '@/components/ui/form';
import { useStartJob } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { JobProgress } from '@/features/jobs/JobProgress';
import { PreviewStep } from '@/features/jobs/PreviewStep';
import { usePreview } from '@/features/jobs/preview';
import type { EndpointInit, WizardRequest } from '@/features/jobs/store';
import { useBackups } from './api';
import { ObjectChecklist } from './ObjectChecklist';

type Init = Extract<WizardRequest, { kind: 'restore' }>;

/** Restore a backup (all or chosen objects) into a database or schema. */
export function RestoreWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const backups = useBackups();
  const p = init.profile?.spec as RestoreSpec | undefined;
  const backupId = p?.backupId ?? init.backupId;
  const backup = backups.data?.find((b) => b.id === backupId);
  const [target, setTarget] = useState<EndpointInit | undefined>(p?.target);
  const effectiveTarget: EndpointInit = target ?? {
    connectionId: backup?.connectionId,
    database: backup?.database,
    schema: backup?.schema,
  };
  const [chosen, setChosen] = useState<SyncObjectRef[] | undefined>(p?.objects);
  const objects = chosen ?? backup?.objects ?? [];
  const [includeData, setIncludeData] = useState(p?.includeData ?? true);
  const [dropExisting, setDropExisting] = useState(p?.dropExisting ?? false);
  const [continueOnError, setContinueOnError] = useState(p?.continueOnError ?? false);
  const [step, setStep] = useState('');
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const ready = useEndpointReady(effectiveTarget);

  const parsed = useMemo(
    () =>
      restoreSpecSchema.safeParse({
        backupId,
        target: effectiveTarget,
        objects:
          chosen && backup && chosen.length < backup.objects.length
            ? chosen.map((o) => ({ type: o.type, name: o.name }))
            : undefined,
        includeData,
        dropExisting,
        continueOnError,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- effectiveTarget derives from these
    [backupId, target, backup, chosen, includeData, dropExisting, continueOnError],
  );
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'restore', spec: parsed.data }
    : undefined;
  const preview = usePreview(spec, step === 'preview');
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const needsConfirm = Boolean(preview.data?.confirm.length);

  return (
    <Wizard
      title={t('restore.title', { name: backup?.name ?? '' })}
      finishLabel={t('restore.start')}
      finishVariant={needsConfirm ? 'destructive' : 'default'}
      pending={start.isPending}
      onStepChange={setStep}
      onClose={onClose}
      done={jobId && <JobProgress jobId={jobId} />}
      onFinish={() =>
        spec && start.mutate({ ...spec, confirm: confirmed }, { onSuccess: (j) => setJobId(j.id) })
      }
      steps={[
        {
          key: 'target',
          title: t('jobs.steps.target'),
          valid: ready && Boolean(backup),
          content: (
            <div className="max-w-md space-y-3">
              <ErrorBox error={backups.error} />
              {backup && (
                <p className="text-xs text-muted-foreground">
                  {t('restore.hint', { engine: backup.engine })}
                </p>
              )}
              <EndpointPicker
                idPrefix="rs-dst"
                writable
                value={effectiveTarget}
                onChange={setTarget}
              />
            </div>
          ),
        },
        {
          key: 'objects',
          title: t('backup.steps.objects'),
          valid: objects.length > 0,
          content: (
            <ObjectChecklist
              objects={backup?.objects ?? []}
              selected={objects}
              onChange={setChosen}
            />
          ),
        },
        {
          key: 'options',
          title: t('jobs.steps.options'),
          content: (
            <div className="max-w-xl space-y-2">
              <Checkbox
                label={t('restore.includeData')}
                checked={includeData}
                disabled={!backup?.includeData}
                onChange={(e) => setIncludeData(e.target.checked)}
              />
              <Checkbox
                label={t('restore.dropExisting')}
                checked={dropExisting}
                onChange={(e) => setDropExisting(e.target.checked)}
              />
              <Checkbox
                label={t('jobs.continueOnError')}
                checked={continueOnError}
                onChange={(e) => setContinueOnError(e.target.checked)}
              />
            </div>
          ),
        },
        {
          key: 'preview',
          title: t('jobs.steps.preview'),
          valid: Boolean(preview.data) && (!needsConfirm || confirmed),
          content: (
            <>
              <PreviewStep
                preview={preview.data}
                error={preview.error}
                loading={preview.isLoading}
                confirmed={confirmed}
                onConfirm={(v) => setConfirmedFor(v ? preview.data : undefined)}
                note={t('restore.previewNote')}
              />
              <ErrorBox error={start.error} />
            </>
          ),
        },
      ]}
    />
  );
}
