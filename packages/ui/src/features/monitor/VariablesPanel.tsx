import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, RefreshCw } from 'lucide-react';
import type { ServerVariable } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ErrorBox } from '@/components/ErrorBox';
import { Input } from '@/components/ui/input';
import { useVariables } from './api';
import { ChangeDialog } from './ChangeDialog';

/** Server variables (MySQL globals, PostgreSQL settings, sp_configure, Oracle parameters). */
export function VariablesPanel({
  connectionId,
  canEdit,
  production,
}: {
  connectionId: string;
  canEdit: boolean;
  production: boolean;
}) {
  const { t } = useTranslation();
  const vars = useVariables(connectionId);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<{ v: ServerVariable; value: string }>();
  const [previewing, setPreviewing] = useState<{ name: string; value: string }>();
  const f = filter.toLowerCase();
  const list = (vars.data ?? []).filter(
    (v) =>
      !f ||
      v.name.toLowerCase().includes(f) ||
      v.value.toLowerCase().includes(f) ||
      v.description?.toLowerCase().includes(f),
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <Input
          aria-label={t('monitor.filterVariables')}
          placeholder={t('monitor.filterVariables')}
          className="h-7 w-72 text-xs"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          {t('monitor.variableCount', { count: list.length })}
        </span>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('common.refresh')}
          onClick={() => void vars.refetch()}
        >
          <RefreshCw />
        </Button>
      </div>
      <ErrorBox error={vars.error} />
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-xs" aria-label={t('monitor.variables')}>
          <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-normal">{t('monitor.col.name')}</th>
              <th className="px-3 py-1.5 font-normal">{t('monitor.col.value')}</th>
              <th className="px-3 py-1.5 font-normal">{t('monitor.col.unit')}</th>
              <th className="px-3 py-1.5 font-normal">{t('monitor.col.description')}</th>
              <th className="px-3 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {list.map((v) => (
              <tr key={v.name} data-testid="variable-row" className="border-t hover:bg-accent/50">
                <td className="px-3 py-1 font-mono">{v.name}</td>
                <td className="max-w-md break-all px-3 py-1 font-mono">{v.value}</td>
                <td className="px-3 py-1 text-muted-foreground">{v.unit ?? v.category}</td>
                <td className="px-3 py-1 text-muted-foreground">
                  {v.description}
                  {v.restart && (
                    <span className="ml-1 rounded bg-amber-500/15 px-1 text-[10px] text-amber-700 dark:text-amber-300">
                      {t('monitor.restart')}
                    </span>
                  )}
                </td>
                <td className="px-3 py-1 text-right">
                  {canEdit && v.editable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('monitor.editVariable', { name: v.name })}
                      onClick={() => setEditing({ v, value: v.value })}
                    >
                      <Pencil />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(undefined)}>
          <DialogContent title={t('monitor.editTitle', { name: editing.v.name })}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPreviewing({ name: editing.v.name, value: editing.value });
                setEditing(undefined);
              }}
            >
              <DialogBody className="space-y-2">
                {editing.v.description && (
                  <p className="text-xs text-muted-foreground">{editing.v.description}</p>
                )}
                <Input
                  aria-label={t('monitor.col.value')}
                  value={editing.value}
                  autoFocus
                  onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                />
              </DialogBody>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>
                  {t('common.cancel')}
                </Button>
                <Button type="submit">{t('monitor.previewSql')}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {previewing && (
        <ChangeDialog
          connectionId={connectionId}
          what="variables"
          body={previewing}
          title={t('monitor.editTitle', { name: previewing.name })}
          production={production}
          onClose={() => setPreviewing(undefined)}
          onDone={() => {
            setPreviewing(undefined);
            void vars.refetch();
          }}
        />
      )}
    </div>
  );
}
