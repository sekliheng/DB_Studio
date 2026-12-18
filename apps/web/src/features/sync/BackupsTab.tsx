import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArchiveRestore, DatabaseBackup, Download, RefreshCw, Trash2 } from 'lucide-react';
import type { BackupInfo } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { Select } from '@/components/ui/form';
import { downloadFile } from '@/features/jobs/api';
import { openWizard } from '@/features/jobs/actions';
import { useBackups, useDeleteBackup } from './api';

const size = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1024 ** 2).toFixed(1)} MB`;

/** Every backup the user made: restore, download or delete one, or start a new backup. */
export function BackupsTab() {
  const { t } = useTranslation();
  const backups = useBackups();
  const remove = useDeleteBackup();
  const [connection, setConnection] = useState('');
  const [deleting, setDeleting] = useState<BackupInfo>();
  const all = backups.data ?? [];
  const connections = [...new Map(all.map((b) => [b.connectionName, b])).keys()].sort();
  const list = connection ? all.filter((b) => b.connectionName === connection) : all;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <h2 className="text-sm font-semibold">{t('backup.tabTitle')}</h2>
        <Select
          aria-label={t('backup.filterConnection')}
          className="ml-4 h-7 w-56 text-xs"
          value={connection}
          onChange={(e) => setConnection(e.target.value)}
        >
          <option value="">{t('backup.allConnections')}</option>
          {connections.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          aria-label={t('common.refresh')}
          onClick={() => void backups.refetch()}
        >
          <RefreshCw />
        </Button>
        <Button size="sm" onClick={() => openWizard({ kind: 'backup' })}>
          <DatabaseBackup /> {t('backup.new')}
        </Button>
      </div>
      <ErrorBox error={backups.error} />
      <div className="min-h-0 flex-1 overflow-auto">
        {!backups.isLoading && !list.length && (
          <p className="p-4 text-sm text-muted-foreground">{t('backup.none')}</p>
        )}
        {list.length > 0 && (
          <table className="w-full text-xs" aria-label={t('backup.tabTitle')}>
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-normal">{t('backup.name')}</th>
                <th className="px-3 py-1.5 font-normal">{t('jobs.connection')}</th>
                <th className="px-3 py-1.5 font-normal">{t('backup.location')}</th>
                <th className="px-3 py-1.5 text-right font-normal">{t('backup.objects')}</th>
                <th className="px-3 py-1.5 text-right font-normal">{t('backup.size')}</th>
                <th className="px-3 py-1.5 font-normal">{t('backup.created')}</th>
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id} data-testid="backup-row" className="border-t hover:bg-accent/50">
                  <td className="px-3 py-1 font-medium">{b.name}</td>
                  <td className="px-3 py-1">
                    {b.connectionName} <span className="text-muted-foreground">({b.engine})</span>
                  </td>
                  <td className="px-3 py-1 font-mono">
                    {[b.database, b.schema].filter(Boolean).join(' / ') || '—'}
                  </td>
                  <td className="px-3 py-1 text-right tabular-nums">
                    {b.objects.length}
                    {!b.includeData && (
                      <span className="ml-1 text-muted-foreground">{t('backup.noData')}</span>
                    )}
                  </td>
                  <td className="px-3 py-1 text-right tabular-nums">{size(b.size)}</td>
                  <td className="px-3 py-1">{new Date(b.createdAt).toLocaleString()}</td>
                  <td className="whitespace-nowrap px-3 py-1 text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openWizard({ kind: 'restore', backupId: b.id })}
                    >
                      <ArchiveRestore /> {t('restore.action')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('jobs.download', { name: b.name })}
                      onClick={() =>
                        downloadFile({
                          id: b.fileId,
                          name: `${b.name}.sql.gz`,
                          size: b.size,
                          createdAt: b.createdAt,
                          expiresAt: '',
                        })
                      }
                    >
                      <Download />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('backup.delete', { name: b.name })}
                      onClick={() => setDeleting(b)}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {deleting && (
        <ConfirmDialog
          title={t('backup.deleteTitle')}
          confirmLabel={t('common.delete')}
          destructive
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setDeleting(undefined)}
          onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(undefined) })}
        >
          <p>{t('backup.deleteConfirm', { name: deleting.name })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
