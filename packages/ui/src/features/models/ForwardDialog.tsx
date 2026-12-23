import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import type { ModelDocument } from '@dbstudio/shared';
import type { Dialect } from '@dbstudio/sql-tools';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { Button } from '@/components/ui/button';
import { downloadScript } from '@/features/sync/api';
import { modelDdl } from './api';

/** Forward engineering: the model's CREATE script, to download or apply to a database. */
export function ForwardDialog({
  doc,
  name,
  onClose,
  onSync,
}: {
  doc: ModelDocument;
  name: string;
  onClose(): void;
  onSync(): void;
}) {
  const { t } = useTranslation();
  const ddl = useQuery({
    queryKey: ['model-ddl', doc],
    queryFn: () => modelDdl(doc),
    retry: false,
    gcTime: 0,
  });
  const statements = ddl.data?.statements ?? [];
  return (
    <SqlPreviewDialog
      title={t('model.forwardTitle', { engine: doc.engine })}
      description={
        <span className="flex items-center gap-2">
          {ddl.isLoading ? t('common.loading') : t('model.forwardHint')}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={!statements.length}
            onClick={() => downloadScript(statements, doc.engine as Dialect, `${name}.sql`)}
          >
            <Download /> {t('sync.downloadScript')}
          </Button>
        </span>
      }
      statements={statements}
      warnings={ddl.data?.warnings}
      error={ddl.error}
      confirmLabel={t('model.syncToDb')}
      onConfirm={onSync}
      onClose={onClose}
    />
  );
}
