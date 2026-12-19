import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ListTree, ScanSearch, Sheet, Workflow } from 'lucide-react';
import type { ObjectSummary } from '@dbstudio/shared';
import { PromptDialog } from '@/components/ConfirmDialog';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { useChange } from '@/features/nosql/useChange';
import { openCollection, type MongoView } from './actions';

const VIEWS: [MongoView, typeof Sheet][] = [
  ['documents', Sheet],
  ['aggregate', Workflow],
  ['indexes', ListTree],
  ['schema', ScanSearch],
];

/** Open a collection on one of its pages. */
export function CollectionMenuItems({
  connectionId,
  object,
}: {
  connectionId: string;
  object: ObjectSummary;
}) {
  const { t } = useTranslation();
  return (
    <>
      {VIEWS.map(([view, Icon]) => (
        <ContextMenuItem
          key={view}
          onSelect={() => openCollection(connectionId, object.database!, object.name, view)}
        >
          <Icon /> {t(`mongo.open.${view}`)}
        </ContextMenuItem>
      ))}
      <ContextMenuSeparator />
    </>
  );
}

/** Name a new collection, preview the command, create it and open it. */
export function NewCollection({
  connectionId,
  database,
  onClose,
}: {
  connectionId: string;
  database: string;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const change = useChange(connectionId, 'mongo');
  const [error, setError] = useState<unknown>();
  return (
    <>
      <PromptDialog
        title={t('mongo.newCollection')}
        label={t('mongo.collectionName')}
        confirmLabel={t('nosql.preview')}
        error={error}
        onClose={onClose}
        onSubmit={(name) => {
          const collection = name.trim();
          change
            .start(
              t('mongo.newCollection'),
              { change: { kind: 'createCollection', database, collection } },
              () => {
                void qc.invalidateQueries({ queryKey: ['meta', connectionId] });
                openCollection(connectionId, database, collection);
                onClose();
              },
            )
            .catch(setError);
        }}
      />
      {change.dialog}
    </>
  );
}
