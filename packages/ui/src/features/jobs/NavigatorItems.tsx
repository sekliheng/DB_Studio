import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  DatabaseBackup,
  FileCode2,
  FileDown,
  FileUp,
  GitCompareArrows,
  Network,
  Rows3,
  Sparkles,
} from 'lucide-react';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { openWizard } from './actions';

/** Import / Export / Transfer / Sync / Backup entries for navigator context menus. */
export function DataMenuItems({
  connectionId,
  database,
  schema,
  table,
  canWrite,
  isTable,
}: {
  connectionId: string;
  database?: string;
  schema?: string;
  /** The table or view the menu is for (object nodes). */
  table?: string;
  canWrite: boolean;
  /** Importing and dumping need a table, not a view. */
  isTable?: boolean;
}) {
  const { t } = useTranslation();
  const at = { connectionId, database, schema };
  const tables = table ? [table] : undefined;
  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => openWizard({ kind: 'export', ...at, tables })}>
        <FileDown /> {t('jobs.menu.export')}
      </ContextMenuItem>
      {canWrite && (!table || isTable) && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'import', ...at, table })}>
          <FileUp /> {t('jobs.menu.import')}
        </ContextMenuItem>
      )}
      {table && isTable && (
        <ContextMenuItem
          onSelect={() => openWizard({ kind: 'export', ...at, tables, format: 'sql' })}
        >
          <FileCode2 /> {t('jobs.menu.dumpSql')}
        </ContextMenuItem>
      )}
      {canWrite && (!table || isTable) && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'transfer', ...at, tables })}>
          <ArrowLeftRight /> {t('jobs.menu.transfer')}
        </ContextMenuItem>
      )}
      {(!table || isTable) && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'dataSync', ...at, tables })}>
          <Rows3 /> {t('sync.menu.data')}
        </ContextMenuItem>
      )}
      {canWrite && !table && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'structureSync', ...at })}>
          <GitCompareArrows /> {t('sync.menu.structure')}
        </ContextMenuItem>
      )}
      {!table && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'backup', ...at })}>
          <DatabaseBackup /> {t('backup.menu')}
        </ContextMenuItem>
      )}
      {canWrite && (!table || isTable) && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'generate', ...at, tables })}>
          <Sparkles /> {t('generate.menu')}
        </ContextMenuItem>
      )}
      {!table && (
        <ContextMenuItem onSelect={() => openWizard({ kind: 'reverseModel', ...at })}>
          <Network /> {t('model.menu.reverse')}
        </ContextMenuItem>
      )}
    </>
  );
}
