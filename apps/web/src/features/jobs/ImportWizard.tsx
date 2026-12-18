import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Upload } from 'lucide-react';
import {
  IMPORT_FORMATS,
  IMPORT_MODES,
  importFormatOptionsSchema,
  importSpecSchema,
  type ImportFormat,
  type ImportFormatOptions,
  type ImportInspectResult,
  type ImportMode,
  type ImportSpec,
  type JobSpec,
} from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  useCapabilities,
  useConnections,
  useObjects,
  useTableStructure,
} from '@/features/connections/api';
import { cn } from '@/lib/utils';
import { inspectImport, uploadFile, useStartJob } from './api';
import { EndpointPicker } from './EndpointPicker';
import { useEndpointReady } from './endpoint';
import {
  FormatOptions,
  MappingTable,
  NewTableColumns,
  SampleTable,
  type MappingRow,
  type NewColumn,
} from './ImportParts';
import { JobProgress } from './JobProgress';
import { PreviewStep } from './PreviewStep';
import { usePreview } from './preview';
import { SaveProfile } from './SaveProfile';
import { endpointMoved, type EndpointInit, type WizardRequest } from './store';

type Init = Extract<WizardRequest, { kind: 'import' }>;

const EXT: Record<string, ImportFormat> = {
  csv: 'csv',
  txt: 'csv',
  tsv: 'tsv',
  tab: 'tsv',
  xlsx: 'xlsx',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  xml: 'xml',
  sql: 'sql',
};

function guessFormat(name: string): ImportFormat {
  return EXT[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'csv';
}

/** Columns of a new table from the detected fields and the suggested native types. */
function newColumns(inspect: ImportInspectResult): NewColumn[] {
  return inspect.fields.map((f) => ({
    source: f.name,
    include: true,
    pk: false,
    name: f.name,
    dataType: f.suggested?.dataType ?? 'varchar',
    length: f.suggested?.length,
    precision: f.suggested?.precision,
    scale: f.suggested?.scale,
    nullable: true,
  }));
}

export function ImportWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const p = init.profile?.spec as ImportSpec | undefined;
  const [file, setFile] = useState<{ id: string; name: string } | undefined>(
    p ? { id: p.fileId, name: p.fileName ?? p.fileId } : undefined,
  );
  const [uploading, setUploading] = useState<number>();
  const [uploadError, setUploadError] = useState<unknown>();
  const [format, setFormat] = useState<ImportFormat>(p?.format ?? 'csv');
  const [options, setOptions] = useState<ImportFormatOptions>(
    p?.options ?? importFormatOptionsSchema.parse({}),
  );
  const [endpoint, setEndpoint] = useState<EndpointInit>(
    p
      ? { connectionId: p.connectionId, database: p.target.database, schema: p.target.schema }
      : { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [newTable, setNewTable] = useState(Boolean(p?.target.create) || (!init.table && !p));
  const [table, setTable] = useState(p?.target.table ?? init.table ?? '');
  const [mappingEdits, setMappingEdits] = useState<Record<string, string>>({});
  const [colEdits, setColEdits] = useState<Record<string, Partial<NewColumn>>>({});
  const [mode, setMode] = useState<ImportMode>(p?.mode ?? 'append');
  const [keyEdit, setKey] = useState<string[] | undefined>(p?.key.length ? p.key : undefined);
  const [batchSize, setBatchSize] = useState(p?.batchSize ?? 500);
  const [continueOnError, setContinueOnError] = useState(p?.continueOnError ?? false);
  const [step, setStep] = useState('');
  const [confirmedFor, setConfirmedFor] = useState<unknown>();
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const sql = format === 'sql';
  const ready = useEndpointReady(endpoint);

  const conns = useConnections();
  const conn = conns.data?.connections.find((c) => c.id === endpoint.connectionId);
  const caps = useCapabilities(conn?.engine);

  const inspect = useQuery({
    queryKey: ['import-inspect', file?.id, format, options, endpoint.connectionId],
    queryFn: () =>
      inspectImport({ fileId: file!.id, format, options, connectionId: endpoint.connectionId }),
    enabled: Boolean(file) && !sql,
    retry: false,
    placeholderData: (prev) => prev,
  });
  const fields = useMemo(() => inspect.data?.fields.map((f) => f.name) ?? [], [inspect.data]);

  const path = { database: endpoint.database, schema: endpoint.schema };
  const tables = useObjects(
    endpoint.connectionId ?? '',
    path,
    'table',
    Boolean(endpoint.connectionId) && !newTable,
  );
  const structure = useTableStructure(
    endpoint.connectionId ?? '',
    !newTable && table ? { ...path, name: table } : undefined,
  );
  const targetCols = useMemo(
    () => structure.data?.columns.map((c) => c.name) ?? [],
    [structure.data],
  );

  // Fields map to same-named columns (case-insensitive) unless the user or a profile chose otherwise.
  const mapping = useMemo<MappingRow[]>(
    () =>
      newTable || !targetCols.length
        ? []
        : fields.map((f) => {
            const chosen = mappingEdits[f] ?? p?.mapping.find((m) => m.source === f)?.target;
            const target =
              chosen !== undefined && (chosen === '' || targetCols.includes(chosen))
                ? chosen
                : (targetCols.find((c) => c.toLowerCase() === f.toLowerCase()) ?? '');
            return { source: f, target };
          }),
    [newTable, targetCols, fields, mappingEdits, p],
  );
  const setMapping = (rows: MappingRow[]) =>
    setMappingEdits(Object.fromEntries(rows.map((r) => [r.source, r.target])));
  const key = useMemo(
    () => keyEdit ?? structure.data?.primaryKey?.columns ?? [],
    [keyEdit, structure.data],
  );
  const cols = useMemo<NewColumn[]>(
    () =>
      inspect.data ? newColumns(inspect.data).map((c) => ({ ...c, ...colEdits[c.source] })) : [],
    [inspect.data, colEdits],
  );
  const setCols = (next: NewColumn[]) =>
    setColEdits(Object.fromEntries(next.map((c) => [c.source, c])));

  const parsed = useMemo(() => {
    const included = cols.filter((c) => c.include);
    return importSpecSchema.safeParse({
      connectionId: endpoint.connectionId,
      fileId: file?.id,
      fileName: file?.name,
      format,
      options,
      target: {
        database: endpoint.database,
        schema: endpoint.schema,
        table: sql ? '-' : table.trim(),
        create:
          newTable && !sql
            ? {
                columns: included.map(({ source: _s, include: _i, pk: _p, ...c }) => c),
                primaryKey: included.filter((c) => c.pk).map((c) => c.name),
              }
            : undefined,
      },
      mapping: sql
        ? []
        : newTable
          ? included.map((c) => ({ source: c.source, target: c.name }))
          : mapping.filter((m) => m.target),
      mode: newTable ? 'append' : mode,
      key: mode === 'update' || mode === 'upsert' || mode === 'delete' ? key : [],
      batchSize,
      continueOnError,
    });
  }, [
    endpoint,
    file,
    format,
    options,
    table,
    newTable,
    cols,
    mapping,
    mode,
    key,
    batchSize,
    continueOnError,
    sql,
  ]);
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'import', spec: parsed.data }
    : undefined;
  const preview = usePreview(spec, step === 'preview');
  // Confirmation applies to the preview it was given for.
  const confirmed = confirmedFor !== undefined && confirmedFor === preview.data;
  const setConfirmed = (v: boolean) => setConfirmedFor(v ? preview.data : undefined);
  const needsConfirm = Boolean(preview.data?.confirm.length);

  const onPick = async (f: File | undefined) => {
    if (!f) return;
    setUploadError(undefined);
    setUploading(0);
    try {
      const stored = await uploadFile(f, setUploading);
      setFile({ id: stored.id, name: stored.name });
      setFormat(guessFormat(f.name));
      if (!table && !init.table)
        setTable(
          f.name
            .replace(/\.[^.]+$/, '')
            .replace(/[^\w]+/g, '_')
            .toLowerCase(),
        );
    } catch (e) {
      setUploadError(e);
    } finally {
      setUploading(undefined);
    }
  };

  const keyed = mode === 'update' || mode === 'upsert' || mode === 'delete';
  return (
    <Wizard
      title={t('jobs.importTitle')}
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
          key: 'file',
          title: t('jobs.steps.file'),
          valid: Boolean(file) && uploading === undefined,
          content: (
            <div className="space-y-3">
              <label
                className="flex cursor-default flex-col items-center gap-2 rounded-md border border-dashed p-8 text-sm hover:bg-accent"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void onPick(e.dataTransfer.files[0]);
                }}
              >
                <Upload className="size-6 text-muted-foreground" />
                <span>{file ? t('jobs.fileChosen', { name: file.name }) : t('jobs.dropFile')}</span>
                <input
                  type="file"
                  className="sr-only"
                  aria-label={t('jobs.chooseFile')}
                  accept=".csv,.tsv,.txt,.tab,.xlsx,.json,.jsonl,.ndjson,.xml,.sql"
                  onChange={(e) => void onPick(e.target.files?.[0])}
                />
              </label>
              {uploading !== undefined && (
                <div className="h-1.5 overflow-hidden rounded bg-muted">
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${Math.round(uploading * 100)}%` }}
                  />
                </div>
              )}
              <ErrorBox error={uploadError} />
              {p && <p className="text-xs text-muted-foreground">{t('jobs.profileFileNote')}</p>}
              <div role="radiogroup" aria-label={t('jobs.format')} className="flex flex-wrap gap-2">
                {IMPORT_FORMATS.map((f) => (
                  <label
                    key={f}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm',
                      format === f && 'border-primary bg-primary/5',
                    )}
                  >
                    <input
                      type="radio"
                      name="import-format"
                      checked={format === f}
                      onChange={() => setFormat(f)}
                    />
                    {t(`jobs.importFormats.${f}`)}
                  </label>
                ))}
              </div>
            </div>
          ),
        },
        {
          key: 'format',
          title: t('jobs.steps.formatOptions'),
          hidden: sql,
          valid: Boolean(inspect.data?.fields.length),
          content: (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <FormatOptions
                format={format}
                value={options}
                onChange={setOptions}
                sheets={inspect.data?.sheets}
              />
              <ErrorBox error={inspect.error} />
              <SampleTable inspect={inspect.data} />
            </div>
          ),
        },
        {
          key: 'target',
          title: t('jobs.steps.target'),
          valid: ready && (sql || Boolean(table.trim())),
          content: (
            <div className="max-w-2xl space-y-3">
              <EndpointPicker
                idPrefix="import"
                writable
                value={endpoint}
                onChange={(v) => {
                  if (endpointMoved(endpoint, v) && !newTable) setTable('');
                  setEndpoint(v);
                }}
              />
              {!sql && (
                <>
                  <div role="radiogroup" className="flex gap-4 pl-[9.75rem]">
                    <label className="flex items-center gap-1.5 text-sm">
                      <input
                        type="radio"
                        name="import-target"
                        checked={!newTable}
                        onChange={() => setNewTable(false)}
                      />
                      {t('jobs.existingTable')}
                    </label>
                    <label className="flex items-center gap-1.5 text-sm">
                      <input
                        type="radio"
                        name="import-target"
                        checked={newTable}
                        onChange={() => setNewTable(true)}
                      />
                      {t('jobs.newTable')}
                    </label>
                  </div>
                  <Field label={t('jobs.table')} htmlFor="import-table">
                    {newTable ? (
                      <Input
                        id="import-table"
                        value={table}
                        onChange={(e) => setTable(e.target.value)}
                      />
                    ) : (
                      <Select
                        id="import-table"
                        value={table}
                        onChange={(e) => setTable(e.target.value)}
                      >
                        <option value="">{t('jobs.chooseTable')}</option>
                        {tables.data?.map((o) => (
                          <option key={o.name} value={o.name}>
                            {o.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </>
              )}
            </div>
          ),
        },
        {
          key: 'mapping',
          title: t('jobs.steps.mapping'),
          hidden: sql,
          valid: newTable
            ? cols.some((c) => c.include && c.name.trim())
            : mapping.some((m) => m.target),
          content: (
            <div className="h-full overflow-auto">
              <ErrorBox error={structure.error} />
              {newTable ? (
                <NewTableColumns
                  columns={cols}
                  dataTypes={caps?.dataTypes ?? []}
                  onChange={setCols}
                />
              ) : (
                <MappingTable rows={mapping} columns={targetCols} onChange={setMapping} />
              )}
            </div>
          ),
        },
        {
          key: 'mode',
          title: t('jobs.steps.mode'),
          valid: !keyed || newTable || key.length > 0,
          content: (
            <div className="max-w-2xl space-y-3">
              {!sql && !newTable && (
                <div role="radiogroup" aria-label={t('jobs.importMode')} className="space-y-1">
                  {IMPORT_MODES.map((m) => (
                    <label
                      key={m}
                      className="flex items-start gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent"
                    >
                      <input
                        type="radio"
                        name="import-mode"
                        className="mt-1"
                        checked={mode === m}
                        onChange={() => setMode(m)}
                      />
                      <span>
                        <span className="font-medium">{t(`jobs.modes.${m}`)}</span>
                        <span className="block text-xs text-muted-foreground">
                          {t(`jobs.modeHints.${m}`)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {!sql && !newTable && keyed && (
                <Field label={t('jobs.keyColumns')} hint={t('jobs.keyColumnsHint')}>
                  <div className="flex flex-wrap gap-3">
                    {mapping
                      .filter((m) => m.target)
                      .map((m) => (
                        <Checkbox
                          key={m.target}
                          label={<span className="font-mono text-xs">{m.target}</span>}
                          checked={key.includes(m.target)}
                          onChange={(e) =>
                            setKey(
                              e.target.checked
                                ? [...key, m.target]
                                : key.filter((k) => k !== m.target),
                            )
                          }
                        />
                      ))}
                  </div>
                </Field>
              )}
              {!sql && (
                <Field label={t('jobs.batchSize')} htmlFor="imp-batch">
                  <Input
                    id="imp-batch"
                    type="number"
                    min={1}
                    max={10000}
                    value={batchSize}
                    onChange={(e) =>
                      setBatchSize(Math.min(10000, Math.max(1, Number(e.target.value) || 1)))
                    }
                  />
                </Field>
              )}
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
              {!parsed.success && <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />}
              <PreviewStep
                preview={preview.data}
                error={preview.error}
                loading={preview.isLoading}
                confirmed={confirmed}
                onConfirm={setConfirmed}
                note={t(sql ? 'jobs.sqlPreviewNote' : 'jobs.importPreviewNote')}
              />
              <ErrorBox error={start.error} />
            </>
          ),
        },
      ]}
    />
  );
}
