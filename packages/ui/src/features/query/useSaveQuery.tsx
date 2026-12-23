import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SavedQuery, SavedQueryInput } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorBox } from '@/components/ErrorBox';
import { api, ApiRequestError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import type { QueryTabState } from './actions';

export const savedKeys = { all: ['saved-queries'] as const };

/** Ctrl+S: update the saved query, or ask for a name and folder the first time. */
export function useSaveQuery(
  tab: WorkspaceTab,
  sql: string,
): { save(): void; pending: boolean; dialog: ReactNode } {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const updateTab = useWorkspace((s) => s.updateTab);
  const state = tab.state as QueryTabState;
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');

  const mutation = useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: SavedQueryInput }) =>
      id
        ? (await api<{ query: SavedQuery }>('PUT', `/saved-queries/${id}`, input)).query
        : (await api<{ query: SavedQuery }>('POST', '/saved-queries', input)).query,
    onSuccess: (q) => {
      updateTab(tab.id, { title: q.name, translate: false, state: { savedQueryId: q.id, sql } });
      void qc.invalidateQueries({ queryKey: savedKeys.all });
      toast.success(t('query.savedToast', { name: q.name }));
      setAsking(false);
    },
    onError: (e, { id }) => {
      if (!id) return; // shown in the dialog
      // A shared query this user may only view, or one that was deleted: offer to save a copy.
      if (e instanceof ApiRequestError && (e.status === 403 || e.status === 404)) {
        setName(tab.title);
        setAsking(true);
      } else toast.error(e.message);
    },
  });

  const base = {
    sql,
    connectionId: state.connectionId ?? null,
    database: state.database ?? null,
    schema: state.schema ?? null,
  };
  const save = () => {
    if (state.savedQueryId)
      mutation.mutate({ id: state.savedQueryId, input: { ...base, name: tab.title } });
    else {
      setName('');
      setAsking(true);
    }
  };

  const dialog = asking && (
    <Dialog open onOpenChange={(o) => !o && setAsking(false)}>
      <DialogContent title={t('query.saveTitle')} className="max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate({ input: { ...base, name, folder } });
          }}
        >
          <DialogBody className="space-y-3">
            <Field label={t('query.queryName')} htmlFor="sq-name">
              <Input
                id="sq-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
            </Field>
            <Field label={t('query.folder')} htmlFor="sq-folder" hint={t('query.folderHint')}>
              <Input id="sq-folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
            </Field>
            <ErrorBox error={mutation.error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={mutation.isPending || !name.trim()}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
  return { save, pending: mutation.isPending, dialog };
}
