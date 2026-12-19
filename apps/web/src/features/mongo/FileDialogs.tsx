import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MONGO_FILE_FORMATS,
  type JobPreview,
  type MongoFileFormat,
  type MongoRef,
} from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { JobProgress } from '@/features/jobs/JobProgress';
import { previewJob, uploadFile, useStartJob } from '@/features/jobs/api';
import type { Doc } from './text';

function FormatSelect({
  value,
  onChange,
}: {
  value: MongoFileFormat;
  onChange(v: MongoFileFormat): void;
}) {
  const { t } = useTranslation();
  return (
    <Select
      id="mongo-format"
      value={value}
      onChange={(e) => onChange(e.target.value as MongoFileFormat)}
    >
      {MONGO_FILE_FORMATS.map((f) => (
        <option key={f} value={f}>
          {t(`mongo.format.${f}`)}
        </option>
      ))}
    </Select>
  );
}

export function ExportDialog({
  connectionId,
  target,
  filter,
  sort,
  onClose,
}: {
  connectionId: string;
  target: MongoRef;
  filter: Doc;
  sort?: Doc;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [format, setFormat] = useState<MongoFileFormat>('json');
  const [all, setAll] = useState(false);
  const [canonical, setCanonical] = useState(false);
  const start = useStartJob();
  const filtered = Object.keys(filter).length > 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('mongo.exportTitle', { name: target.collection })}>
        <DialogBody className="space-y-3">
          {start.data ? (
            <JobProgress jobId={start.data.id} />
          ) : (
            <>
              <Field label={t('mongo.formatLabel')} htmlFor="mongo-format">
                <FormatSelect value={format} onChange={setFormat} />
              </Field>
              {filtered && (
                <Checkbox
                  label={t('mongo.exportAll')}
                  checked={all}
                  onChange={(e) => setAll(e.target.checked)}
                />
              )}
              {format !== 'csv' && (
                <Checkbox
                  label={t('mongo.canonical')}
                  checked={canonical}
                  onChange={(e) => setCanonical(e.target.checked)}
                />
              )}
              <ErrorBox error={start.error} />
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
          {!start.data && (
            <Button
              disabled={start.isPending}
              onClick={() =>
                start.mutate({
                  kind: 'mongoExport',
                  spec: {
                    ...target,
                    connectionId,
                    format,
                    canonical,
                    sort,
                    filter: all ? {} : filter,
                  },
                })
              }
            >
              {t('mongo.export')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ImportDialog({
  connectionId,
  target,
  onClose,
}: {
  connectionId: string;
  target: MongoRef;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [format, setFormat] = useState<MongoFileFormat>('json');
  const [file, setFile] = useState<{ file: File; id?: string }>();
  const [progress, setProgress] = useState<number>();
  const [preview, setPreview] = useState<JobPreview>();
  const [error, setError] = useState<unknown>();
  const start = useStartJob();
  const spec = (fileId: string) =>
    ({ kind: 'mongoImport', spec: { ...target, connectionId, format, fileId } }) as const;

  const pick = (f: File | undefined) => {
    setPreview(undefined);
    setError(undefined);
    setFile(f && { file: f });
    if (f && /\.csv$/i.test(f.name)) setFormat('csv');
    else if (f && /\.(jsonl|ndjson)$/i.test(f.name)) setFormat('ndjson');
    else if (f) setFormat('json');
  };
  const load = async () => {
    setError(undefined);
    try {
      setProgress(0);
      const id = file!.id ?? (await uploadFile(file!.file, setProgress)).id;
      setFile({ ...file!, id });
      setPreview(await previewJob(spec(id)));
    } catch (e) {
      setError(e);
    } finally {
      setProgress(undefined);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('mongo.importTitle', { name: target.collection })}
        className="max-w-2xl"
      >
        <DialogBody className="space-y-3">
          {start.data ? (
            <JobProgress jobId={start.data.id} />
          ) : (
            <>
              <Field label={t('mongo.file')} htmlFor="mongo-file">
                <input
                  id="mongo-file"
                  type="file"
                  accept=".json,.jsonl,.ndjson,.csv"
                  className="pt-1.5 text-xs"
                  onChange={(e) => pick(e.target.files?.[0])}
                />
              </Field>
              <Field label={t('mongo.formatLabel')} htmlFor="mongo-format">
                <FormatSelect
                  value={format}
                  onChange={(v) => {
                    setFormat(v);
                    setPreview(undefined);
                  }}
                />
              </Field>
              {progress !== undefined && (
                <p className="text-xs text-muted-foreground">
                  {t('mongo.uploading', { percent: Math.round(progress * 100) })}
                </p>
              )}
              {preview && (
                <>
                  <p className="text-xs text-muted-foreground">{t('mongo.importSample')}</p>
                  <pre
                    data-testid="sql-preview"
                    className="max-h-64 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs"
                  >
                    {preview.statements.join('\n')}
                  </pre>
                  {preview.confirm.includes('production') && (
                    <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
                      {t('nosql.production')}
                    </p>
                  )}
                </>
              )}
              <ErrorBox error={error ?? start.error} />
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
          {!start.data &&
            (preview ? (
              <Button
                disabled={start.isPending}
                onClick={() => start.mutate({ ...spec(file!.id!), confirm: true })}
              >
                {t('mongo.import')}
              </Button>
            ) : (
              <Button disabled={!file || progress !== undefined} onClick={() => void load()}>
                {t('nosql.preview')}
              </Button>
            ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
