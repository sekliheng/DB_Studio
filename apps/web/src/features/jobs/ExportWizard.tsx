import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EXPORT_FORMATS,
  exportOptionsSchema,
  exportSpecSchema,
  type ExportFormat,
  type ExportOptions,
  type ExportSpec,
  type JobSpec,
} from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { Checkbox, Field, Select, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorBox } from '@/components/ErrorBox';
import { useTableStructure } from '@/features/connections/api';
import { cn } from '@/lib/utils';
import { useStartJob } from './api';
import { EndpointPicker } from './EndpointPicker';
import { useEndpointReady } from './endpoint';
import { JobProgress } from './JobProgress';
import { PreviewStep } from './PreviewStep';
import { usePreview } from './preview';
import { SaveProfile } from './SaveProfile';
import { endpointMoved, type EndpointInit, type WizardRequest } from './store';
import { TableChecklist } from './TableChecklist';

type Init = Extract<WizardRequest, { kind: 'export' }>;
type TableOpts = Record<string, { columns?: string[]; where?: string }>;

function initialState(init: Init) {
  const p = init.profile?.spec as ExportSpec | undefined;
  const tableOpts: TableOpts = {};
  if (p?.source.kind === 'tables')
    for (const t of p.source.tables) tableOpts[t.name] = { columns: t.columns, where: t.where };
  return {
    endpoint: (p
      ? { connectionId: p.connectionId, database: p.database, schema: p.schema }
      : {
          connectionId: init.connectionId,
          database: init.database,
          schema: init.schema,
        }) as EndpointInit,
    query: p?.source.kind === 'query' ? { sql: p.source.sql, name: p.source.name } : init.query,
    tables: p?.source.kind === 'tables' ? p.source.tables.map((t) => t.name) : (init.tables ?? []),
    tableOpts,
    format: (p?.format ?? init.format ?? 'csv') as ExportFormat,
    options:
      p?.options ?? exportOptionsSchema.parse(init.format === 'sql' ? { sqlCreate: true } : {}),
    fileName: p?.fileName ?? '',
  };
}

export function ExportWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const [s, setS] = useState(() => initialState(init));
  const [active, setActive] = useState<string>(s.tables[0] ?? '');
  const [step, setStep] = useState('');
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const ready = useEndpointReady(s.endpoint);
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((x) => ({ ...x, [k]: v }));
  const setOpt = <K extends keyof ExportOptions>(k: K, v: ExportOptions[K]) =>
    setS((x) => ({ ...x, options: { ...x.options, [k]: v } }));

  const parsed = useMemo(
    () =>
      exportSpecSchema.safeParse({
        ...s.endpoint,
        source: s.query
          ? { kind: 'query', sql: s.query.sql, name: s.query.name }
          : {
              kind: 'tables',
              tables: s.tables.map((name) => ({
                name,
                columns: s.tableOpts[name]?.columns,
                where: s.tableOpts[name]?.where?.trim() || undefined,
              })),
            },
        format: s.format,
        options: s.options,
        fileName: s.fileName.trim() || undefined,
      }),
    [s],
  );
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'export', spec: parsed.data }
    : undefined;
  const preview = usePreview(spec, step === 'summary');
  const text = !['xlsx', 'sql'].includes(s.format);

  return (
    <Wizard
      title={t('jobs.exportTitle')}
      finishLabel={t('jobs.start')}
      pending={start.isPending}
      onStepChange={setStep}
      onClose={onClose}
      footerExtra={<SaveProfile spec={spec} profile={init.profile} />}
      done={jobId && <JobProgress jobId={jobId} />}
      onFinish={() =>
        spec &&
        start.mutate({ ...spec, title: init.profile?.name }, { onSuccess: (j) => setJobId(j.id) })
      }
      steps={[
        {
          key: 'source',
          title: t('jobs.steps.source'),
          valid: ready && (Boolean(s.query) || s.tables.length > 0),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <EndpointPicker
                idPrefix="export"
                value={s.endpoint}
                onChange={(v: EndpointInit) =>
                  setS((x) => ({
                    ...x,
                    endpoint: v,
                    tables: endpointMoved(x.endpoint, v) ? [] : x.tables,
                  }))
                }
              />
              {s.query ? (
                <>
                  <Field label={t('jobs.queryName')} htmlFor="export-qname">
                    <Input
                      id="export-qname"
                      value={s.query.name}
                      onChange={(e) => set('query', { ...s.query!, name: e.target.value })}
                    />
                  </Field>
                  <Textarea
                    readOnly
                    value={s.query.sql}
                    aria-label={t('jobs.query')}
                    className="min-h-32 flex-1"
                  />
                </>
              ) : (
                <TableChecklist
                  views
                  endpoint={s.endpoint}
                  selected={s.tables}
                  onChange={(tables) => {
                    set('tables', tables);
                    if (!tables.includes(active)) setActive(tables[0] ?? '');
                  }}
                />
              )}
            </div>
          ),
        },
        {
          key: 'format',
          title: t('jobs.steps.format'),
          content: (
            <div role="radiogroup" aria-label={t('jobs.format')} className="grid grid-cols-3 gap-2">
              {EXPORT_FORMATS.map((f) => (
                <label
                  key={f}
                  className={cn(
                    'flex cursor-default flex-col gap-0.5 rounded-md border p-3 hover:bg-accent',
                    s.format === f && 'border-primary bg-primary/5',
                  )}
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="radio"
                      name="export-format"
                      value={f}
                      checked={s.format === f}
                      onChange={() => set('format', f)}
                    />
                    {t(`jobs.formats.${f}`)}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {t(`jobs.formatHints.${f}`)}
                  </span>
                </label>
              ))}
            </div>
          ),
        },
        {
          key: 'columns',
          title: t('jobs.steps.columns'),
          hidden: Boolean(s.query),
          content: (
            <div className="flex h-full min-h-0 gap-3">
              <ul
                className="w-48 shrink-0 overflow-auto rounded-md border p-1"
                aria-label={t('jobs.tables')}
              >
                {s.tables.map((n) => (
                  <li key={n}>
                    <button
                      type="button"
                      onClick={() => setActive(n)}
                      className={cn(
                        'w-full truncate rounded px-2 py-1 text-left font-mono text-xs hover:bg-accent',
                        active === n && 'bg-accent font-semibold',
                      )}
                    >
                      {n}
                    </button>
                  </li>
                ))}
              </ul>
              {active && (
                <TableColumns
                  key={active}
                  endpoint={s.endpoint}
                  table={active}
                  value={s.tableOpts[active] ?? {}}
                  onChange={(v) => set('tableOpts', { ...s.tableOpts, [active]: v })}
                />
              )}
            </div>
          ),
        },
        {
          key: 'options',
          title: t('jobs.steps.options'),
          content: (
            <div className="max-w-xl space-y-2">
              {s.format === 'csv' && (
                <Field label={t('jobs.opt.delimiter')} htmlFor="exp-delim">
                  <Select
                    id="exp-delim"
                    value={s.options.delimiter}
                    onChange={(e) => setOpt('delimiter', e.target.value)}
                  >
                    {[',', ';', '|', '\t'].map((d) => (
                      <option key={d} value={d}>
                        {d === '\t' ? 'Tab' : d}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {(s.format === 'csv' || s.format === 'tsv') && (
                <Field label={t('jobs.opt.quote')} htmlFor="exp-quote">
                  <Select
                    id="exp-quote"
                    value={s.options.quote}
                    onChange={(e) => setOpt('quote', e.target.value)}
                  >
                    <option value={'"'}>"</option>
                    <option value="'">'</option>
                    <option value="">{t('jobs.opt.none')}</option>
                  </Select>
                </Field>
              )}
              {['csv', 'tsv', 'xlsx'].includes(s.format) && (
                <Checkbox
                  label={t('jobs.opt.header')}
                  checked={s.options.header}
                  onChange={(e) => setOpt('header', e.target.checked)}
                />
              )}
              {['csv', 'tsv', 'markdown', 'html'].includes(s.format) && (
                <Field label={t('jobs.opt.nullText')} htmlFor="exp-null">
                  <Input
                    id="exp-null"
                    value={s.options.nullText}
                    onChange={(e) => setOpt('nullText', e.target.value)}
                  />
                </Field>
              )}
              {text && (
                <>
                  <Field label={t('jobs.opt.lineEnding')} htmlFor="exp-eol">
                    <Select
                      id="exp-eol"
                      value={s.options.lineEnding}
                      onChange={(e) => setOpt('lineEnding', e.target.value as 'lf' | 'crlf')}
                    >
                      <option value="lf">LF (macOS, Linux)</option>
                      <option value="crlf">CRLF (Windows)</option>
                    </Select>
                  </Field>
                  <Checkbox
                    label={t('jobs.opt.bom')}
                    checked={s.options.bom}
                    onChange={(e) => setOpt('bom', e.target.checked)}
                  />
                </>
              )}
              {s.format === 'json' && (
                <Checkbox
                  label={t('jobs.opt.jsonPretty')}
                  checked={s.options.jsonPretty}
                  onChange={(e) => setOpt('jsonPretty', e.target.checked)}
                />
              )}
              {s.format === 'xml' && (
                <>
                  <Field label={t('jobs.opt.xmlRoot')} htmlFor="exp-xroot">
                    <Input
                      id="exp-xroot"
                      value={s.options.xmlRoot}
                      onChange={(e) => setOpt('xmlRoot', e.target.value)}
                    />
                  </Field>
                  <Field label={t('jobs.opt.xmlRow')} htmlFor="exp-xrow">
                    <Input
                      id="exp-xrow"
                      value={s.options.xmlRow}
                      onChange={(e) => setOpt('xmlRow', e.target.value)}
                    />
                  </Field>
                </>
              )}
              {s.format === 'sql' && (
                <>
                  {!s.query && (
                    <Checkbox
                      label={t('jobs.opt.sqlCreate')}
                      checked={s.options.sqlCreate}
                      onChange={(e) => setOpt('sqlCreate', e.target.checked)}
                    />
                  )}
                  <Field label={t('jobs.opt.rowsPerInsert')} htmlFor="exp-rpi">
                    <Input
                      id="exp-rpi"
                      type="number"
                      min={1}
                      max={1000}
                      value={s.options.sqlRowsPerInsert}
                      onChange={(e) =>
                        setOpt('sqlRowsPerInsert', Math.max(1, Number(e.target.value) || 1))
                      }
                    />
                  </Field>
                </>
              )}
              {!s.query && s.tables.length > 1 && !['xlsx', 'sql'].includes(s.format) && (
                <p className="text-xs text-muted-foreground">{t('jobs.zipNote')}</p>
              )}
            </div>
          ),
        },
        {
          key: 'summary',
          title: t('jobs.steps.summary'),
          valid: Boolean(spec) && Boolean(preview.data),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <Field label={t('jobs.fileName')} htmlFor="exp-file" hint={t('jobs.fileNameHint')}>
                <Input
                  id="exp-file"
                  value={s.fileName}
                  placeholder={s.query?.name ?? (s.tables.length === 1 ? s.tables[0] : 'export')}
                  onChange={(e) => set('fileName', e.target.value)}
                />
              </Field>
              {!parsed.success && <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />}
              <PreviewStep
                preview={preview.data}
                error={preview.error}
                loading={preview.isLoading}
                confirmed
                onConfirm={() => undefined}
                note={t('jobs.exportPreviewNote')}
              />
              <ErrorBox error={start.error} />
            </div>
          ),
        },
      ]}
    />
  );
}

/** Columns to export and an optional WHERE condition for one table. */
function TableColumns({
  endpoint,
  table,
  value,
  onChange,
}: {
  endpoint: EndpointInit;
  table: string;
  value: { columns?: string[]; where?: string };
  onChange(v: { columns?: string[]; where?: string }): void;
}) {
  const { t } = useTranslation();
  const structure = useTableStructure(endpoint.connectionId ?? '', {
    database: endpoint.database,
    schema: endpoint.schema,
    name: table,
  });
  const all = structure.data?.columns.map((c) => c.name) ?? [];
  const chosen = new Set(value.columns ?? all);
  const toggle = (c: string) => {
    const next = all.filter((n) => (n === c ? !chosen.has(c) : chosen.has(n)));
    onChange({ ...value, columns: next.length === all.length ? undefined : next });
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <ErrorBox error={structure.error} />
      <ul
        className="min-h-0 flex-1 columns-2 overflow-auto rounded-md border p-2"
        aria-label={t('jobs.columns')}
      >
        {all.map((c) => (
          <li key={c}>
            <Checkbox
              label={<span className="font-mono text-xs">{c}</span>}
              checked={chosen.has(c)}
              onChange={() => toggle(c)}
            />
          </li>
        ))}
      </ul>
      <Field label={t('jobs.where')} htmlFor="exp-where" hint={t('jobs.whereHint')}>
        <Input
          id="exp-where"
          className="font-mono text-xs"
          value={value.where ?? ''}
          onChange={(e) => onChange({ ...value, where: e.target.value })}
        />
      </Field>
    </div>
  );
}
