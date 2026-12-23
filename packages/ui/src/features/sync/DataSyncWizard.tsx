import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import {
  dataSyncSpecSchema,
  isJobFinished,
  type DataSyncSpec,
  type JobSpec,
} from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { useJob, useStartJob } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { JobProgress, StatusBadge } from '@/features/jobs/JobProgress';
import { PreviewStep } from '@/features/jobs/PreviewStep';
import { usePreview } from '@/features/jobs/preview';
import { SaveProfile } from '@/features/jobs/SaveProfile';
import { endpointMoved, type EndpointInit, type WizardRequest } from '@/features/jobs/store';
import { TableChecklist } from '@/features/jobs/TableChecklist';
import { DataSyncResults } from './DataSyncResults';

type Init = Extract<WizardRequest, { kind: 'dataSync' }>;
type Ops = { insert: boolean; update: boolean; delete: boolean };
const DEFAULT_OPS: Ops = { insert: true, update: true, delete: false };
const OPS = ['insert', 'update', 'delete'] as const;

/** Compare table rows by primary key, review the differences, then apply them. */
export function DataSyncWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const p = init.profile?.spec as DataSyncSpec | undefined;
  const [source, setSource] = useState<EndpointInit>(
    p?.source ?? { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [target, setTarget] = useState<EndpointInit>(p?.target ?? {});
  const [tables, setTables] = useState<string[]>(p?.tables.map((x) => x.name) ?? init.tables ?? []);
  const [ops, setOps] = useState<Record<string, Ops>>(
    Object.fromEntries(
      (p?.tables ?? []).map((x) => [
        x.name,
        { insert: x.insert, update: x.update, delete: x.delete },
      ]),
    ),
  );
  const [continueOnError, setContinueOnError] = useState(p?.continueOnError ?? false);
  const [step, setStep] = useState('');
  const [compareId, setCompareId] = useState<string>();
  const [comparedSpec, setComparedSpec] = useState<string>();
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const compareStart = useStartJob();
  const sourceReady = useEndpointReady(source);
  const targetReady = useEndpointReady(target);
  const opsOf = (n: string) => ops[n] ?? DEFAULT_OPS;

  const specFor = (apply: boolean) =>
    dataSyncSpecSchema.safeParse({
      source,
      target,
      tables: tables.map((name) => ({ name, ...opsOf(name) })),
      apply,
      continueOnError,
    });
  const parsed = useMemo(
    () => specFor(true),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- specFor reads exactly these
    [source, target, tables, ops, continueOnError],
  );
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'dataSync', spec: parsed.data }
    : undefined;
  const specKey = JSON.stringify([source, target, tables.map((n) => [n, opsOf(n)])]);
  const compared = useJob(compareId);
  const compareDone = compared.data && isJobFinished(compared.data.status);
  // The comparison shown belongs to the current choices.
  const fresh = comparedSpec === specKey;
  const preview = usePreview(spec, step === 'preview');
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const needsConfirm = Boolean(preview.data?.confirm.length);

  const runCompare = () => {
    const s = specFor(false);
    if (!s.success) return;
    compareStart.mutate(
      { kind: 'dataSync', spec: s.data },
      {
        onSuccess: (j) => {
          setCompareId(j.id);
          setComparedSpec(specKey);
        },
      },
    );
  };

  return (
    <Wizard
      title={t('sync.dataTitle')}
      finishLabel={t('sync.apply')}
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
              <p className="text-xs text-muted-foreground">{t('sync.dataHint')}</p>
              <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-4">
                <section>
                  <h4 className="mb-2 text-xs font-semibold">{t('jobs.source')}</h4>
                  <EndpointPicker
                    idPrefix="ds-src"
                    value={source}
                    onChange={(v) => {
                      if (endpointMoved(source, v)) setTables([]);
                      setSource(v);
                    }}
                  />
                </section>
                <ArrowRight className="mt-8 size-5 text-muted-foreground" />
                <section>
                  <h4 className="mb-2 text-xs font-semibold">{t('jobs.target')}</h4>
                  <EndpointPicker idPrefix="ds-dst" writable value={target} onChange={setTarget} />
                </section>
              </div>
            </div>
          ),
        },
        {
          key: 'tables',
          title: t('jobs.steps.tables'),
          valid: tables.length > 0,
          content: (
            <div className="grid h-full min-h-0 grid-cols-2 gap-4">
              <TableChecklist endpoint={source} selected={tables} onChange={setTables} />
              <div className="min-h-0 overflow-auto rounded-md border">
                <table className="w-full text-xs" aria-label={t('sync.operations')}>
                  <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1 font-normal">{t('jobs.table')}</th>
                      {OPS.map((o) => (
                        <th key={o} className="px-2 py-1 text-center font-normal">
                          {t(`sync.ops.${o}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tables.map((n) => (
                      <tr key={n} className="border-t">
                        <td className="px-2 py-1 font-mono">{n}</td>
                        {OPS.map((o) => (
                          <td key={o} className="px-2 py-1 text-center">
                            <input
                              type="checkbox"
                              aria-label={t('sync.opFor', { op: t(`sync.ops.${o}`), table: n })}
                              checked={opsOf(n)[o]}
                              onChange={(e) =>
                                setOps({ ...ops, [n]: { ...opsOf(n), [o]: e.target.checked } })
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ),
        },
        {
          key: 'compare',
          title: t('sync.steps.compare'),
          valid: Boolean(fresh && compared.data?.status === 'succeeded'),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-2">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  onClick={runCompare}
                  disabled={!spec || compareStart.isPending || (compared.data && !compareDone)}
                >
                  {t(compareId ? 'sync.compareAgain' : 'sync.compare')}
                </Button>
                {compared.data && <StatusBadge status={compared.data.status} />}
                {compareId && !fresh && (
                  <span className="text-xs text-amber-700 dark:text-amber-400">
                    {t('sync.stale')}
                  </span>
                )}
              </div>
              <ErrorBox error={compareStart.error} />
              {compareId && compared.data?.status !== 'succeeded' && (
                <JobProgress jobId={compareId} />
              )}
              {compared.data?.result?.dataSync && (
                <div className="min-h-0 flex-1">
                  <DataSyncResults
                    result={compared.data.result.dataSync}
                    file={compared.data.file}
                  />
                </div>
              )}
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
                note={t('sync.dataPreviewNote')}
              />
              <div className="mt-2">
                <Checkbox
                  label={t('jobs.continueOnError')}
                  checked={continueOnError}
                  onChange={(e) => setContinueOnError(e.target.checked)}
                />
              </div>
              <ErrorBox error={start.error} />
            </>
          ),
        },
      ]}
    />
  );
}
