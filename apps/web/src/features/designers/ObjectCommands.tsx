import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { hasRole, type ObjectRef, type PublicConnection } from '@dbstudio/shared';
import { PromptDialog } from '@/components/ConfirmDialog';
import { useMe } from '@/features/auth/hooks';
import { useWorkspace } from '@/stores/workspace';
import { useDesign } from './useDesign';

/** Rename, truncate and drop from the navigator: each goes through the SQL Preview dialog. */
export function useObjectCommands(
  conn: PublicConnection,
  ref: ObjectRef,
): {
  canWrite: boolean;
  rename(): void;
  truncate(): void;
  drop(): void;
  dialogs: ReactNode;
} {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const [renaming, setRenaming] = useState(false);
  const design = useDesign(conn.id, ref.database, {
    onDone: (_r, action) => {
      if (action.kind === 'drop' || action.kind === 'rename') closeTabsOf(conn.id, ref);
    },
  });
  const canWrite = Boolean(me && hasRole(me.role, 'developer') && !conn.readOnly);
  return {
    canWrite,
    rename: () => setRenaming(true),
    truncate: () => void design.preview({ kind: 'truncate', ref }),
    drop: () => void design.preview({ kind: 'drop', ref }),
    dialogs: (
      <>
        {renaming && (
          <PromptDialog
            title={t('designer.renameTitle', { name: ref.name })}
            label={t('designer.newName')}
            initial={ref.name}
            confirmLabel={t('designer.previewSql')}
            onClose={() => setRenaming(false)}
            onSubmit={(newName) => {
              setRenaming(false);
              if (newName && newName !== ref.name)
                void design.preview({ kind: 'rename', ref, newName });
            }}
          />
        )}
        {design.dialog}
      </>
    ),
  };
}

/** Close designer / data tabs of an object that no longer exists under its name. */
function closeTabsOf(connectionId: string, ref: ObjectRef) {
  const ws = useWorkspace.getState();
  for (const tab of ws.tabs) {
    const s = tab.state as
      | { connectionId?: string; name?: string; table?: string; schema?: string; database?: string }
      | undefined;
    if (!s || s.connectionId !== connectionId) continue;
    if ((s.name ?? s.table) !== ref.name || (s.schema ?? undefined) !== ref.schema) continue;
    if (tab.kind === 'designer' || tab.kind === 'data') ws.closeTab(tab.id);
  }
}
