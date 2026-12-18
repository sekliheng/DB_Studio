import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { transferSpecSchema, type JobSpec, type TransferSpec } from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { transferTypes, useStartJob } from './api';
import { EndpointPicker } from './EndpointPicker';
import { useEndpointReady } from './endpoint';
import { JobProgress } from './JobProgress';
import { PreviewStep } from './PreviewStep';
import { usePreview } from './preview';
import { SaveProfile } from './SaveProfile';
import { endpointMoved, type EndpointInit, type WizardRequest } from './store';
import { TableChecklist } from './TableChecklist';

type Init = Extract<WizardRequest, { kind: 'transfer' }>;
type Options = TransferSpec['options'];

const DEFAULT_OPTIONS: Options = transferSpecSchema.shape.options.parse(undefined);

export function TransferWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const p = init.profile?.spec as TransferSpec | undefined;
  const [source, setSource] = useState<EndpointInit>(
    p?.source ?? { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [target, setTarget] = useState<EndpointInit>(p?.target ?? {});
  const [tables, setTables] = useState<string[]>(p?.tables.map((x) => x.name) ?? init.tables ?? []);
  const [renames, setRenames] = useState<Record<string, string>>(
    Object.fromEntries(
      (p?.tables ?? []).filter((x) => x.targetName).map((x) => [x.name, x.targetName!]),
    ),
  );
  const [options, setOptions] = useState<Options>(p?.options ?? DEFAULT_OPTIONS);
  const [overrides, setOverrides] = useState<Record<string, string>>(p?.typeMap ?? {});
  const [step, setStep] = useState('');
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const sourceReady = useEndpointReady(source);
  const targetReady = useEndpointReady(target);
  const opt = <K extends keyof Options>(k: K, v: Options[K]) =>
    setOptions((o) => ({ ...o, [k]: v }));

  const types = useQuery({
    queryKey: ['transfer-types', source, target, tables],
    queryFn: () =>
      transferTypes({
        source: source as Required<Pick<EndpointInit, 'connectionId'>> & EndpointInit,
        target: target as Required<Pick<EndpointInit, 'connectionId'>> & EndpointInit,
        tables,
      }),
    enabled: step === 'types' && sourceReady && targetReady && tables.length > 0,
    retry: false,
  });

  const parsed = useMemo(
    () =>
      transferSpecSchema.safeParse({
        source,
        target,
        tables: tables.map((name) => ({ name, targetName: renames[name]?.trim() || undefined })),
        options,
        typeMap: Object.fromEntries(
          Object.entries(overrides).filter(([k, v]) => v.trim() && v !== types.data?.defaults[k]),
        ),
      }),
    [source, target, tables, renames, options, overrides, types.data],
  );
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'transfer', spec: parsed.data }
    : undefined;
  const preview = usePreview(spec, step === 'preview');
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const setConfirmed = (v: boolean) => setConfirmedFor(v ? preview.data : undefined);
  const needsConfirm = Boolean(preview.data?.confirm.length);

  return (
    <Wizard
      title={t('jobs.transferTitle')}
      finishLabel={t('jobs.start')}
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
            <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-4">
              <section>
                <h4 className="mb-2 text-xs font-semibold">{t('jobs.source')}</h4>
                <EndpointPicker
                  idPrefix="tr-src"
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
                <EndpointPicker idPrefix="tr-dst" writable value={target} onChange={setTarget} />
              </section>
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
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1 font-normal">{t('jobs.sourceTable')}</th>
                      <th className="px-2 py-1 font-normal">{t('jobs.targetTable')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tables.map((n) => (
                      <tr key={n} className="border-t">
                        <td className="px-2 py-1 font-mono">{n}</td>
                        <td className="px-2 py-0.5">
                          <Input
                            aria-label={t('jobs.targetNameFor', { table: n })}
                            className="h-7 font-mono text-xs"
                            placeholder={n}
                            value={renames[n] ?? ''}
                            onChange={(e) => setRenames({ ...renames, [n]: e.target.value })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ),
        },
        {
          key: 'options',
          title: t('jobs.steps.options'),
          content: (
            <div className="max-w-xl space-y-2">
              <Checkbox
                label={t('jobs.tr.createTables')}
                checked={options.createTables}
                onChange={(e) => opt('createTables', e.target.checked)}
              />
              <Checkbox
                label={t('jobs.tr.dropTarget')}
                checked={options.dropTarget}
                onChange={(e) => opt('dropTarget', e.target.checked)}
              />
              <Checkbox
                label={t('jobs.tr.emptyTarget')}
                checked={options.emptyTarget}
                onChange={(e) => opt('emptyTarget', e.target.checked)}
              />
              <Checkbox
                label={t('jobs.tr.copyData')}
                checked={options.copyData}
                onChange={(e) => opt('copyData', e.target.checked)}
              />
              <Checkbox
                label={t('jobs.tr.indexes')}
                checked={options.indexes}
                onChange={(e) => opt('indexes', e.target.checked)}
              />
              <Checkbox
                label={t('jobs.tr.foreignKeys')}
                checked={options.foreignKeys}
                onChange={(e) => opt('foreignKeys', e.target.checked)}
              />
              <Checkbox
                label={t('jobs.continueOnError')}
                checked={options.continueOnError}
                onChange={(e) => opt('continueOnError', e.target.checked)}
              />
              <Field label={t('jobs.batchSize')} htmlFor="tr-batch">
                <Input
                  id="tr-batch"
                  type="number"
                  min={1}
                  max={10000}
                  value={options.batchSize}
                  onChange={(e) =>
                    opt('batchSize', Math.min(10000, Math.max(1, Number(e.target.value) || 1)))
                  }
                />
              </Field>
            </div>
          ),
        },
        {
          key: 'types',
          title: t('jobs.steps.types'),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-2">
              <p className="text-xs text-muted-foreground">{t('jobs.typesHint')}</p>
              <ErrorBox error={types.error} />
              {types.isLoading && (
                <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
              )}
              <div className="min-h-0 flex-1 overflow-auto rounded-md border">
                <table className="w-full text-xs" aria-label={t('jobs.typeMap')}>
                  <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1 font-normal">{t('jobs.sourceType')}</th>
                      <th className="px-2 py-1 font-normal">{t('jobs.targetType')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(types.data?.defaults ?? {}).map(([src, dst]) => (
                      <tr key={src} className="border-t">
                        <td className="px-2 py-1 font-mono">{src}</td>
                        <td className="px-2 py-0.5">
                          <Input
                            aria-label={t('jobs.targetTypeFor', { type: src })}
                            className="h-7 w-56 font-mono text-xs"
                            list="transfer-types"
                            value={overrides[src] ?? dst}
                            onChange={(e) => setOverrides({ ...overrides, [src]: e.target.value })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <datalist id="transfer-types">
                  {types.data?.targetTypes.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
            </div>
          ),
        },
        {
          key: 'preview',
          title: t('jobs.steps.preview'),
          valid: Boolean(preview.data) && (!needsConfirm || confirmed),
          content: (
            <>
              {!parsed.success && <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />}
              <PreviewStep
                preview={preview.data}
                error={preview.error}
                loading={preview.isLoading}
                confirmed={confirmed}
                onConfirm={setConfirmed}
                note={t('jobs.transferPreviewNote')}
              />
              <ErrorBox error={start.error} />
            </>
          ),
        },
      ]}
    />
  );
}
