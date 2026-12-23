import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generateSpecSchema, type GenerateSpec, type JobSpec } from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useObjects } from '@/features/connections/api';
import { useStartJob } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { JobProgress } from '@/features/jobs/JobProgress';
import { PreviewStep } from '@/features/jobs/PreviewStep';
import { usePreview } from '@/features/jobs/preview';
import { SaveProfile } from '@/features/jobs/SaveProfile';
import { endpointMoved, type EndpointInit, type WizardRequest } from '@/features/jobs/store';
import { TableChecklist } from '@/features/jobs/TableChecklist';
import { useGeneratePlan, useGeneratePreview } from './api';
import { TableEditor, type TableConfig } from './TableEditor';

type Init = Extract<WizardRequest, { kind: 'generate' }>;
const DEFAULT_ROWS = 1000;

/** Test data: pick tables, set rows and a generator per column, preview, then insert. */
export function GenerateWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const p = init.profile?.spec as GenerateSpec | undefined;
  const [target, setTarget] = useState<EndpointInit>(
    p
      ? { connectionId: p.connectionId, database: p.database, schema: p.schema }
      : { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [tables, setTables] = useState<string[]>(
    p?.tables.map((x) => x.table) ?? init.tables ?? [],
  );
  /** Edits over the suggested plan, per table (profiles start with their saved settings). */
  const [edits, setEdits] = useState<Record<string, TableConfig>>(
    Object.fromEntries(
      (p?.tables ?? []).map((x) => [x.table, { rows: x.rows, empty: x.empty, columns: x.columns }]),
    ),
  );
  const [current, setCurrent] = useState<string>();
  const [batchSize, setBatchSize] = useState(p?.batchSize ?? 500);
  const [seed, setSeed] = useState<number | undefined>(p?.seed);
  const [continueOnError, setContinueOnError] = useState(p?.continueOnError ?? false);
  const [step, setStep] = useState('target');
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const ready = useEndpointReady(target);
  const at = { database: target.database, schema: target.schema };
  const allTables = useObjects(target.connectionId ?? '', at, 'table', ready);
  const plan = useGeneratePlan(target.connectionId, at, tables, ready && step !== 'target');

  const configs = useMemo(() => {
    const out: Record<string, TableConfig> = {};
    for (const pt of plan.data?.tables ?? [])
      out[pt.table] = edits[pt.table] ?? {
        rows: DEFAULT_ROWS,
        empty: false,
        columns: Object.fromEntries(pt.columns.map((c) => [c.name, c.generator])),
      };
    return out;
  }, [plan.data, edits]);

  const parsed = useMemo(
    () =>
      generateSpecSchema.safeParse({
        connectionId: target.connectionId,
        ...at,
        tables: (plan.data?.tables ?? []).map((pt) => ({ table: pt.table, ...configs[pt.table]! })),
        batchSize,
        seed,
        continueOnError,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target, plan.data, configs, batchSize, seed, continueOnError],
  );
  const spec: JobSpec | undefined =
    parsed.success && parsed.data.tables.length
      ? { kind: 'generate', spec: parsed.data }
      : undefined;
  const sample = useGeneratePreview(
    spec?.kind === 'generate' ? spec.spec : undefined,
    step === 'sample',
  );
  const preview = usePreview(spec, step === 'preview');
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const needsConfirm = Boolean(preview.data?.confirm.length);
  const start = useStartJob();
  const shown = current && configs[current] ? current : plan.data?.tables[0]?.table;
  const shownPlan = plan.data?.tables.find((x) => x.table === shown);
  const tableNames = (allTables.data ?? []).map((o) => o.name);

  return (
    <Wizard
      title={t('generate.title')}
      finishLabel={t('generate.start')}
      finishVariant={needsConfirm ? 'destructive' : 'default'}
      pending={start.isPending}
      onClose={onClose}
      onStepChange={setStep}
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
          key: 'target',
          title: t('generate.steps.target'),
          valid: ready && tables.length > 0,
          content: (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <p className="text-xs text-muted-foreground">{t('generate.hint')}</p>
              <div className="max-w-md">
                <EndpointPicker
                  idPrefix="gen"
                  value={target}
                  onChange={(v) => {
                    if (endpointMoved(target, v)) {
                      setTables([]);
                      setEdits({});
                    }
                    setTarget(v);
                  }}
                />
              </div>
              {ready && <TableChecklist endpoint={target} selected={tables} onChange={setTables} />}
            </div>
          ),
        },
        {
          key: 'columns',
          title: t('generate.steps.columns'),
          valid: Boolean(plan.data) && parsed.success,
          content: (
            <div className="flex h-full min-h-0 gap-3">
              <ErrorBox error={plan.error} />
              {plan.isLoading && (
                <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
              )}
              {plan.data && (
                <>
                  <ol
                    className="w-44 shrink-0 space-y-0.5 overflow-auto text-xs"
                    aria-label={t('generate.order')}
                  >
                    {plan.data.tables.map((pt, i) => (
                      <li key={pt.table}>
                        <button
                          type="button"
                          className={cn(
                            'w-full truncate rounded px-2 py-1 text-left hover:bg-accent',
                            pt.table === shown && 'bg-accent font-medium',
                          )}
                          onClick={() => setCurrent(pt.table)}
                        >
                          {i + 1}. {pt.table}
                          <span className="ml-1 text-muted-foreground">
                            ({configs[pt.table]?.rows.toLocaleString()})
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                  {shownPlan && (
                    <div className="min-w-0 flex-1">
                      <TableEditor
                        plan={shownPlan}
                        config={configs[shownPlan.table]!}
                        tables={tableNames}
                        onChange={(c) => setEdits((e) => ({ ...e, [shownPlan.table]: c }))}
                      />
                      {!parsed.success && (
                        <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ),
        },
        {
          key: 'sample',
          title: t('generate.steps.sample'),
          valid: Boolean(sample.data),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto">
              <p className="text-xs text-muted-foreground">{t('generate.sampleHint')}</p>
              <ErrorBox error={sample.error} />
              {sample.isLoading && (
                <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
              )}
              {sample.data?.tables.map((st) => (
                <section key={st.table}>
                  <h3 className="mb-1 text-xs font-semibold">{st.table}</h3>
                  <div className="overflow-auto rounded-md border">
                    <table
                      className="w-full text-xs"
                      aria-label={t('generate.sampleOf', { table: st.table })}
                    >
                      <thead className="bg-panel text-left text-muted-foreground">
                        <tr>
                          {st.columns.map((c) => (
                            <th key={c} className="whitespace-nowrap px-2 py-1 font-normal">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {st.rows.map((r, i) => (
                          <tr key={i} className="border-t">
                            {r.map((v, j) => (
                              <td
                                key={j}
                                className="max-w-56 truncate whitespace-nowrap px-2 py-0.5 font-mono"
                              >
                                {v === null ? (
                                  <span className="text-muted-foreground">NULL</span>
                                ) : (
                                  String(v)
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          ),
        },
        {
          key: 'preview',
          title: t('jobs.steps.preview'),
          valid: Boolean(preview.data) && (!needsConfirm || confirmed),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <div className="flex flex-wrap items-end gap-4">
                <Field label={t('generate.batchSize')} htmlFor="gen-batch">
                  <Input
                    id="gen-batch"
                    type="number"
                    min={1}
                    max={10000}
                    className="w-28"
                    value={batchSize}
                    onChange={(e) =>
                      setBatchSize(Math.min(10000, Math.max(1, Number(e.target.value) || 1)))
                    }
                  />
                </Field>
                <Field label={t('generate.seed')} htmlFor="gen-seed">
                  <Input
                    id="gen-seed"
                    type="number"
                    className="w-28"
                    placeholder={t('generate.seedRandom')}
                    value={seed ?? ''}
                    onChange={(e) =>
                      setSeed(
                        e.target.value === '' ? undefined : Math.trunc(Number(e.target.value)),
                      )
                    }
                  />
                </Field>
                <Checkbox
                  label={t('jobs.continueOnError')}
                  checked={continueOnError}
                  onChange={(e) => setContinueOnError(e.target.checked)}
                />
              </div>
              <div className="min-h-0 flex-1">
                <PreviewStep
                  preview={preview.data}
                  error={preview.error}
                  loading={preview.isLoading}
                  confirmed={confirmed}
                  onConfirm={(v) => setConfirmedFor(v ? preview.data : undefined)}
                />
              </div>
              <ErrorBox error={start.error} />
            </div>
          ),
        },
      ]}
    />
  );
}
