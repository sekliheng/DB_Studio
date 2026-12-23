import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  backupSpecSchema,
  SYNC_OBJECT_TYPES,
  syncObjectName,
  type BackupSpec,
  type JobSpec,
  type SyncObjectRef,
} from '@dbstudio/shared';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useCapabilities, useConnections, useObjectsOfTypes } from '@/features/connections/api';
import { useStartJob } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import { JobProgress } from '@/features/jobs/JobProgress';
import { SaveProfile } from '@/features/jobs/SaveProfile';
import { endpointMoved, type EndpointInit, type WizardRequest } from '@/features/jobs/store';
import { ObjectChecklist } from './ObjectChecklist';
import { syncKeys } from './api';

type Init = Extract<WizardRequest, { kind: 'backup' }>;

/** Back up a database or schema (all or chosen objects, with or without data). */
export function BackupWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const p = init.profile?.spec as BackupSpec | undefined;
  const [source, setSource] = useState<EndpointInit>(
    p
      ? { connectionId: p.connectionId, database: p.database, schema: p.schema }
      : { connectionId: init.connectionId, database: init.database, schema: init.schema },
  );
  const [all, setAll] = useState(!p?.objects);
  const [objects, setObjects] = useState<SyncObjectRef[]>(p?.objects ?? []);
  const [includeData, setIncludeData] = useState(p?.includeData ?? true);
  const [name, setName] = useState(p?.name ?? '');
  const [jobId, setJobId] = useState<string>();
  const start = useStartJob();
  const ready = useEndpointReady(source);
  const conns = useConnections();
  const conn = conns.data?.connections.find((c) => c.id === source.connectionId);
  const caps = useCapabilities(conn?.engine);
  const types = SYNC_OBJECT_TYPES.filter((x) => caps?.objectTypes.includes(x));
  const lists = useObjectsOfTypes(
    source.connectionId ?? '',
    { database: source.database, schema: source.schema },
    types,
    ready && !all,
  );
  const available = lists.flatMap((q, i) =>
    (q.data ?? []).map((o) => ({ type: types[i]!, name: syncObjectName(o) })),
  );

  const parsed = useMemo(
    () =>
      backupSpecSchema.safeParse({
        connectionId: source.connectionId,
        database: source.database,
        schema: source.schema,
        objects: all ? undefined : objects,
        includeData,
        name: name.trim() || undefined,
      }),
    [source, all, objects, includeData, name],
  );
  const spec: JobSpec | undefined = parsed.success
    ? { kind: 'backup', spec: parsed.data }
    : undefined;

  return (
    <Wizard
      title={t('backup.title')}
      finishLabel={t('backup.start')}
      pending={start.isPending}
      onClose={onClose}
      footerExtra={<SaveProfile spec={spec} profile={init.profile} />}
      done={jobId && <JobProgress jobId={jobId} />}
      onFinish={() =>
        spec &&
        start.mutate(
          { ...spec, title: init.profile?.name },
          {
            onSuccess: (j) => {
              setJobId(j.id);
              void qc.invalidateQueries({ queryKey: syncKeys.backups });
            },
          },
        )
      }
      steps={[
        {
          key: 'source',
          title: t('jobs.steps.source'),
          valid: ready,
          content: (
            <div className="max-w-md space-y-3">
              <p className="text-xs text-muted-foreground">{t('backup.hint')}</p>
              <EndpointPicker
                idPrefix="bk-src"
                value={source}
                onChange={(v) => {
                  if (endpointMoved(source, v)) setObjects([]);
                  setSource(v);
                }}
              />
            </div>
          ),
        },
        {
          key: 'objects',
          title: t('backup.steps.objects'),
          valid: all || objects.length > 0,
          content: (
            <div className="flex h-full min-h-0 flex-col gap-2">
              <Checkbox
                label={t('backup.allObjects')}
                checked={all}
                onChange={(e) => setAll(e.target.checked)}
              />
              {!all && (
                <ObjectChecklist
                  objects={available}
                  selected={objects}
                  onChange={setObjects}
                  loading={lists.some((q) => q.isLoading)}
                />
              )}
            </div>
          ),
        },
        {
          key: 'options',
          title: t('jobs.steps.options'),
          content: (
            <div className="max-w-md space-y-3">
              <Field label={t('backup.name')} htmlFor="bk-name">
                <Input
                  id="bk-name"
                  value={name}
                  placeholder={t('backup.namePlaceholder')}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Checkbox
                label={t('backup.includeData')}
                checked={includeData}
                onChange={(e) => setIncludeData(e.target.checked)}
              />
              <p className="text-xs text-muted-foreground">{t('backup.formatNote')}</p>
              {!parsed.success && <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />}
              <ErrorBox error={start.error} />
            </div>
          ),
        },
      ]}
    />
  );
}
