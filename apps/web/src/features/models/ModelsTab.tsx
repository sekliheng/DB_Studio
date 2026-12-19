import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FilePlus2, FolderInput, RefreshCw, Trash2 } from 'lucide-react';
import { emptyModel, ENGINE_LABELS, type Engine, type ModelSummary } from '@dbstudio/shared';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { useDrivers } from '@/features/connections/api';
import { openWizard } from '@/features/jobs/actions';
import { ItemSharing } from '@/features/sharing/ItemSharing';
import { useWorkspace } from '@/stores/workspace';
import { openModel } from './actions';
import { useDeleteModel, useModels, useSaveModel } from './api';

/** Saved models: open, create (empty or from a database) or delete one. */
export function ModelsTab() {
  const { t } = useTranslation();
  const models = useModels();
  const save = useSaveModel();
  const remove = useDeleteModel();
  const drivers = useDrivers();
  const closeTab = useWorkspace((s) => s.closeTab);
  const [engine, setEngine] = useState<Engine>('postgres');
  const [deleting, setDeleting] = useState<ModelSummary>();
  const engines = (drivers.data?.drivers ?? [])
    .filter((d) => d.capabilities.kind === 'sql')
    .map((d) => d.engine);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <h2 className="text-sm font-semibold">{t('model.tabTitle')}</h2>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          aria-label={t('common.refresh')}
          onClick={() => void models.refetch()}
        >
          <RefreshCw />
        </Button>
        <Select
          aria-label={t('model.engine')}
          className="h-7 w-36 text-xs"
          value={engine}
          onChange={(e) => setEngine(e.target.value as Engine)}
        >
          {engines.map((x) => (
            <option key={x} value={x}>
              {ENGINE_LABELS[x]}
            </option>
          ))}
        </Select>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              { name: t('model.untitled'), document: emptyModel(engine) },
              { onSuccess: (m) => openModel(m.id, m.name) },
            )
          }
        >
          <FilePlus2 /> {t('model.new')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => openWizard({ kind: 'reverseModel' })}>
          <FolderInput /> {t('model.reverse')}
        </Button>
      </div>
      <ErrorBox error={models.error ?? save.error} />
      <div className="min-h-0 flex-1 overflow-auto">
        {!models.isLoading && !models.data?.length && (
          <p className="p-4 text-sm text-muted-foreground">{t('model.none')}</p>
        )}
        {Boolean(models.data?.length) && (
          <table className="w-full text-xs" aria-label={t('model.tabTitle')}>
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-normal">{t('model.name')}</th>
                <th className="px-3 py-1.5 font-normal">{t('model.engine')}</th>
                <th className="px-3 py-1.5 text-right font-normal">{t('model.tables')}</th>
                <th className="px-3 py-1.5 font-normal">{t('model.updated')}</th>
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {models.data!.map((m) => (
                <tr
                  key={m.id}
                  data-testid="model-row"
                  className="cursor-default border-t hover:bg-accent/50"
                  onDoubleClick={() => openModel(m.id, m.name)}
                >
                  <td className="px-3 py-1">
                    <button
                      type="button"
                      className="font-medium hover:underline"
                      onClick={() => openModel(m.id, m.name)}
                    >
                      {m.name}
                    </button>
                  </td>
                  <td className="px-3 py-1">{ENGINE_LABELS[m.engine]}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{m.entities}</td>
                  <td className="px-3 py-1">{new Date(m.updatedAt).toLocaleString()}</td>
                  <td className="flex items-center justify-end px-3 py-1">
                    <ItemSharing kind="model" item={m} />
                    {m.mine && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('model.delete', { name: m.name })}
                        onClick={() => setDeleting(m)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {deleting && (
        <ConfirmDialog
          title={t('model.deleteTitle')}
          confirmLabel={t('common.delete')}
          destructive
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setDeleting(undefined)}
          onConfirm={() =>
            remove.mutate(deleting.id, {
              onSuccess: () => {
                closeTab(`model-${deleting.id}`);
                setDeleting(undefined);
              },
            })
          }
        >
          <p>{t('model.deleteConfirm', { name: deleting.name })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
