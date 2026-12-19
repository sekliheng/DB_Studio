import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Wizard } from '@/components/Wizard';
import { ErrorBox } from '@/components/ErrorBox';
import { Input } from '@/components/ui/input';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';
import { useEndpointReady } from '@/features/jobs/endpoint';
import type { EndpointInit, WizardRequest } from '@/features/jobs/store';
import { TableChecklist } from '@/features/jobs/TableChecklist';
import { openModel } from './actions';
import { reverseEngineer, useSaveModel } from './api';

type Init = Extract<WizardRequest, { kind: 'reverseModel' }>;

/** Reverse engineering: tables of a database or schema become a new model. */
export function ReverseWizard({ init, onClose }: { init: Init; onClose(): void }) {
  const { t } = useTranslation();
  const [source, setSource] = useState<EndpointInit>({
    connectionId: init.connectionId,
    database: init.database,
    schema: init.schema,
  });
  const [tables, setTables] = useState<string[]>([]);
  const [name, setName] = useState('');
  const ready = useEndpointReady(source);
  const save = useSaveModel();
  const create = useMutation({
    mutationFn: async () => {
      const document = await reverseEngineer({
        source: source as EndpointInit & { connectionId: string },
        tables: tables.length ? tables : undefined,
      });
      const fallback = source.schema ?? source.database ?? t('model.untitled');
      return save.mutateAsync({ name: name.trim() || fallback, document });
    },
    onSuccess: (m) => {
      openModel(m.id, m.name);
      onClose();
    },
  });
  return (
    <Wizard
      title={t('model.reverseTitle')}
      finishLabel={t('model.reverseCreate')}
      pending={create.isPending}
      onClose={onClose}
      onFinish={() => create.mutate()}
      steps={[
        {
          key: 'source',
          title: t('jobs.steps.source'),
          valid: ready,
          content: (
            <div className="max-w-md space-y-3">
              <p className="text-xs text-muted-foreground">{t('model.reverseHint')}</p>
              <EndpointPicker idPrefix="rev" value={source} onChange={setSource} />
            </div>
          ),
        },
        {
          key: 'tables',
          title: t('jobs.steps.tables'),
          valid: ready,
          content: (
            <div className="flex h-full min-h-0 flex-col gap-2">
              <label className="flex max-w-md items-center gap-2 text-xs">
                {t('model.name')}
                <Input
                  aria-label={t('model.name')}
                  className="h-7 text-xs"
                  placeholder={source.schema ?? source.database}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <p className="text-xs text-muted-foreground">{t('model.reverseTablesHint')}</p>
              <div className="min-h-0 flex-1">
                <TableChecklist endpoint={source} selected={tables} onChange={setTables} />
              </div>
              <ErrorBox error={create.error} />
            </div>
          ),
        },
      ]}
    />
  );
}
