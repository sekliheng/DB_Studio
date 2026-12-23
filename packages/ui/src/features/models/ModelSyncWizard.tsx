import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Download } from 'lucide-react';
import {
  ENGINE_LABELS,
  modelSyncSpecSchema,
  type JobSpec,
  type ModelSyncSpec,
} from '@dbstudio/shared';
import type { Dialect } from '@dbstudio/sql-tools';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Checkbox, Select } from '@/components/ui/form';
import { useConnections } from '@/features/connections/api';
import { useStartJob } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { JobProgress } from '@/features/jobs/JobProgress';
import { PreviewStep } from '@/features/jobs/PreviewStep';
import { usePreview } from '@/features/jobs/preview';
import { SaveProfile } from '@/features/jobs/SaveProfile';
import type { EndpointInit, WizardRequest } from '@/features/jobs/store';
import { downloadScript } from '@/features/sync/api';
import { diffKey } from '@/features/sync/diff';
import { DiffPane } from '@/features/sync/DiffPane';
import { DiffTree } from '@/features/sync/DiffTree';
import { compareModel, useModels } from './api';

type Init = Extract<WizardRequest, { kind: 'modelSync' }>;

/** Compare a saved model with a database and deploy the differences (the model is the source). */
export function ModelSyncWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const p = init.profile?.spec as ModelSyncSpec | undefined;
  const models = useModels();
  const [modelId, setModelId] = useState(p?.modelId ?? init.modelId ?? '');
  const [target, setTarget] = useState<EndpointInit>(
    p?.target ?? { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [showIdentical, setShowIdentical] = useState(false);
  const [continueOnError, setContinueOnError] = useState(p?.continueOnError ?? false);
  const [current, setCurrent] = useState<string>();
  const [step, setStep] = useState('');
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const targetReady = useEndpointReady(target);
  const conns = useConnections();
  const engine = conns.data?.connections.find((c) => c.id === target.connectionId)?.engine;
  const model = models.data?.find((m) => m.id === modelId);
  const mismatch =
    model &&
    engine &&
    model.engine !== engine &&
    !(['mysql', 'mariadb'].includes(model.engine) && ['mysql', 'mariadb'].includes(engine));

  const compare = useQuery({
    queryKey: ['model-compare', modelId, target],
    queryFn: () => compareModel(modelId, target),
    enabled: step === 'compare' || step === 'preview',
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const items = useMemo(() => compare.data?.items ?? [], [compare.data]);
  const differing = items.filter((i) => i.status !== 'identical');
  const selected = differing.filter((i) => !excluded.has(diffKey(i)));

  const parsed = modelSyncSpecSchema.safeParse({
    modelId,
    target,
    items: selected.map((i) => ({ type: i.type, name: i.name })),
    continueOnError,
  });
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'modelSync', spec: parsed.data }
    : undefined;
  const preview = usePreview(spec, step === 'preview');
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const needsConfirm = Boolean(preview.data?.confirm.length);
  const currentItem = items.find((i) => diffKey(i) === current);

  return (
    <Wizard
      title={t('model.syncTitle')}
      finishLabel={t('sync.deploy')}
      finishVariant={needsConfirm ? 'destructive' : 'default'}
      pending={start.isPending}
      onStepChange={setStep}
      onClose={onClose}
      footerExtra={<SaveProfile spec={spec} profile={init.profile} />}
      done={jobId && <JobProgress jobId={jobId} />}
      onFinish={() =>
        spec &&
        start.mutate(
          { ...spec, confirm: confirmed, title: init.profile?.name },
          { onSuccess: (j) => setJobId(j.id) },
        )
      }
      steps={[
        {
          key: 'endpoints',
          title: t('jobs.steps.endpoints'),
          valid: Boolean(model) && targetReady && !mismatch,
          content: (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">{t('model.syncHint')}</p>
              <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-4">
                <section>
                  <h4 className="mb-2 text-xs font-semibold">{t('model.sourceModel')}</h4>
                  <Select
                    aria-label={t('model.sourceModel')}
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                  >
                    <option value="">{t('model.chooseModel')}</option>
                    {models.data?.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({ENGINE_LABELS[m.engine]})
                      </option>
                    ))}
                  </Select>
                </section>
                <ArrowRight className="mt-8 size-5 text-muted-foreground" />
                <section>
                  <h4 className="mb-2 text-xs font-semibold">{t('jobs.target')}</h4>
                  <EndpointPicker idPrefix="ms-dst" writable value={target} onChange={setTarget} />
                </section>
              </div>
              {mismatch && (
                <p role="alert" className="text-xs text-destructive">
                  {t('model.engineMismatch', {
                    model: ENGINE_LABELS[model.engine],
                    target: ENGINE_LABELS[engine],
                  })}
                </p>
              )}
            </div>
          ),
        },
        {
          key: 'compare',
          title: t('sync.steps.compare'),
          valid: selected.length > 0,
          content: (
            <div className="grid h-full min-h-0 grid-cols-[18rem_1fr] gap-3">
              <div className="flex min-h-0 flex-col gap-2">
                <ErrorBox error={compare.error} />
                {compare.isLoading && (
                  <p className="text-xs text-muted-foreground">{t('sync.comparing')}</p>
                )}
                {compare.data && (
                  <>
                    <p className="text-xs text-muted-foreground" data-testid="compare-summary">
                      {t('sync.summary', {
                        differing: differing.length,
                        identical: items.length - differing.length,
                      })}
                    </p>
                    <Checkbox
                      label={t('sync.showIdentical')}
                      checked={showIdentical}
                      onChange={(e) => setShowIdentical(e.target.checked)}
                    />
                  </>
                )}
                <DiffTree
                  items={items}
                  excluded={excluded}
                  onExcluded={setExcluded}
                  current={current}
                  onCurrent={setCurrent}
                  showIdentical={showIdentical}
                />
              </div>
              <div className="min-h-0 overflow-hidden rounded-md border">
                {currentItem ? (
                  <DiffPane
                    item={currentItem}
                    source={{}}
                    target={target}
                    dialect={engine as Dialect | undefined}
                  />
                ) : (
                  <p className="p-3 text-xs text-muted-foreground">{t('sync.pickItem')}</p>
                )}
              </div>
            </div>
          ),
        },
        {
          key: 'preview',
          title: t('jobs.steps.preview'),
          valid: Boolean(preview.data?.statements.length) && (!needsConfirm || confirmed),
          content: (
            <>
              <PreviewStep
                preview={preview.data}
                error={preview.error}
                loading={preview.isLoading}
                confirmed={confirmed}
                onConfirm={(v) => setConfirmedFor(v ? preview.data : undefined)}
                note={t('sync.structurePreviewNote')}
              />
              <div className="mt-2 flex items-center gap-3">
                <Checkbox
                  label={t('jobs.continueOnError')}
                  checked={continueOnError}
                  onChange={(e) => setContinueOnError(e.target.checked)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  disabled={!preview.data?.statements.length || !engine}
                  onClick={() =>
                    downloadScript(preview.data!.statements, engine as Dialect, 'model-sync.sql')
                  }
                >
                  <Download /> {t('sync.downloadScript')}
                </Button>
              </div>
              <ErrorBox error={start.error} />
            </>
          ),
        },
      ]}
    />
  );
}
