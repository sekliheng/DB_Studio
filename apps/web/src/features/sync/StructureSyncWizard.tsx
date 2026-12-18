import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Download } from 'lucide-react';
import {
  structureSyncSpecSchema,
  type JobSpec,
  type SchemaDiffItem,
  type SchemaDiffStatus,
  type StructureSyncSpec,
} from '@dbstudio/shared';
import type { Dialect } from '@dbstudio/sql-tools';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { useConnections } from '@/features/connections/api';
import { useStartJob } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { JobProgress } from '@/features/jobs/JobProgress';
import { PreviewStep } from '@/features/jobs/PreviewStep';
import { usePreview } from '@/features/jobs/preview';
import { SaveProfile } from '@/features/jobs/SaveProfile';
import type { EndpointInit, WizardRequest } from '@/features/jobs/store';
import { compareStructures, downloadScript } from './api';
import { DiffPane } from './DiffPane';

type Init = Extract<WizardRequest, { kind: 'structureSync' }>;

const STATUS_ORDER: SchemaDiffStatus[] = ['different', 'sourceOnly', 'targetOnly', 'identical'];
const keyOf = (i: { type: string; name: string }) => `${i.type}\u0000${i.name}`;

/** Compare two schemas, pick the differences and deploy them to the target. */
export function StructureSyncWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const p = init.profile?.spec as StructureSyncSpec | undefined;
  const [source, setSource] = useState<EndpointInit>(
    p?.source ?? { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [target, setTarget] = useState<EndpointInit>(p?.target ?? {});
  /** Unchecked items (everything that differs is selected by default). */
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [showIdentical, setShowIdentical] = useState(false);
  const [continueOnError, setContinueOnError] = useState(p?.continueOnError ?? false);
  const [current, setCurrent] = useState<string>();
  const [step, setStep] = useState('');
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const sourceReady = useEndpointReady(source);
  const targetReady = useEndpointReady(target);
  const conns = useConnections();
  const engine = conns.data?.connections.find((c) => c.id === target.connectionId)?.engine;

  const compare = useQuery({
    queryKey: ['structure-compare', source, target],
    queryFn: () =>
      compareStructures({
        source: source as Required<Pick<EndpointInit, 'connectionId'>> & EndpointInit,
        target: target as Required<Pick<EndpointInit, 'connectionId'>> & EndpointInit,
      }),
    enabled: step !== '' && step !== 'endpoints' && sourceReady && targetReady,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const items = useMemo(() => compare.data?.items ?? [], [compare.data]);
  const differing = items.filter((i) => i.status !== 'identical');
  const selected = differing.filter((i) => !excluded.has(keyOf(i)));

  // Parsed on every render: the preview query key compares the spec by value.
  const parsed = structureSyncSpecSchema.safeParse({
    source,
    target,
    items: selected.map((i) => ({ type: i.type, name: i.name })),
    continueOnError,
  });
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'structureSync', spec: parsed.data }
    : undefined;
  const preview = usePreview(spec, step === 'preview');
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const needsConfirm = Boolean(preview.data?.confirm.length);
  const currentItem = items.find((i) => keyOf(i) === current);

  const toggle = (i: SchemaDiffItem, on: boolean) => {
    const next = new Set(excluded);
    if (on) next.delete(keyOf(i));
    else next.add(keyOf(i));
    setExcluded(next);
  };
  const shown = items.filter((i) => showIdentical || i.status !== 'identical');
  const groups = STATUS_ORDER.map((s) => ({
    status: s,
    list: shown.filter((i) => i.status === s),
  })).filter((g) => g.list.length);

  return (
    <Wizard
      title={t('sync.structureTitle')}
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
          valid: sourceReady && targetReady,
          content: (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">{t('sync.structureHint')}</p>
              <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-4">
                <section>
                  <h4 className="mb-2 text-xs font-semibold">{t('jobs.source')}</h4>
                  <EndpointPicker idPrefix="ss-src" value={source} onChange={setSource} />
                </section>
                <ArrowRight className="mt-8 size-5 text-muted-foreground" />
                <section>
                  <h4 className="mb-2 text-xs font-semibold">{t('jobs.target')}</h4>
                  <EndpointPicker idPrefix="ss-dst" writable value={target} onChange={setTarget} />
                </section>
              </div>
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
                {compare.data?.warnings.map((w) => (
                  <p key={w} className="text-[11px] text-amber-700 dark:text-amber-400">
                    {w}
                  </p>
                ))}
                <div
                  className="min-h-0 flex-1 overflow-auto rounded-md border"
                  role="tree"
                  aria-label={t('sync.differences')}
                >
                  {groups.map((g) => (
                    <div key={g.status} role="group" aria-label={t(`sync.status.${g.status}`)}>
                      <div className="sticky top-0 border-b bg-panel px-2 py-1 text-[11px] font-semibold">
                        {t(`sync.status.${g.status}`)} ({g.list.length})
                      </div>
                      {g.list.map((i) => (
                        <div
                          key={keyOf(i)}
                          role="treeitem"
                          aria-selected={current === keyOf(i)}
                          data-testid="diff-item"
                          className={`flex items-center gap-1.5 px-2 py-0.5 text-xs hover:bg-accent ${
                            current === keyOf(i) ? 'bg-accent' : ''
                          }`}
                          onClick={() => setCurrent(keyOf(i))}
                        >
                          {i.status !== 'identical' && (
                            <input
                              type="checkbox"
                              aria-label={t('sync.include', { name: i.name })}
                              checked={!excluded.has(keyOf(i))}
                              onChange={(e) => toggle(i, e.target.checked)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          )}
                          <span className="text-muted-foreground">{t(`sync.types.${i.type}`)}</span>
                          <span className="truncate font-mono">{i.name}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
              <div className="min-h-0 overflow-hidden rounded-md border">
                {currentItem ? (
                  <DiffPane
                    item={currentItem}
                    source={source}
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
              {!parsed.success && <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />}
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
                    downloadScript(
                      preview.data!.statements,
                      engine as Dialect,
                      'structure-sync.sql',
                    )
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
