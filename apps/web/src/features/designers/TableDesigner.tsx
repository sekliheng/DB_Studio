import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DesignAction, WorkspaceTabLike } from './types';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCapabilities, useConnection, useTableStructure } from '@/features/connections/api';
import { designerSaved, openDesigner, openNewDesigner } from './actions';
import { DesignerShell } from './Shell';
import { SqlPreviewPane } from './SqlPreviewPane';
import { useDesign } from './useDesign';
import { useDraft } from './useDraft';
import { FieldsTab } from './table/FieldsTab';
import { ChecksTab, ForeignKeysTab, IndexesTab } from './table/KeysTabs';
import { CommentTab, OptionsTab, TriggersTab } from './table/OptionsTab';
import { emptyTable, fromDraft, toDraft, validateTable, type TableDraft } from './table/model';

const TABS = [
  'fields',
  'indexes',
  'foreignKeys',
  'uniques',
  'checks',
  'triggers',
  'options',
  'comment',
  'sql',
] as const;

export function TableDesigner({ tab }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const s = tab.state;
  const conn = useConnection(s.connectionId);
  const caps = useCapabilities(conn?.engine);
  const path = { database: s.database, schema: s.schema };
  const existing = useTableStructure(
    s.connectionId,
    s.name ? { ...path, name: s.name } : undefined,
  );
  const initial = useMemo(
    () =>
      s.name ? existing.data && toDraft(existing.data) : conn && emptyTable(path, conn.engine),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [existing.data, conn?.engine, s.name],
  );
  const { draft, setDraft, dirty, reset } = useDraft<TableDraft>(tab.id, initial);
  const [active, setActive] = useState<(typeof TABS)[number]>('fields');

  const built = useMemo(() => (draft ? fromDraft(draft) : null), [draft]);
  const problems = built ? validateTable(built.table) : [];
  const action: DesignAction | null =
    !built || !dirty
      ? null
      : s.name && existing.data
        ? {
            kind: 'alterTable',
            before: existing.data,
            after: built.table,
            renamedColumns: built.renamedColumns,
          }
        : { kind: 'createTable', table: built.table };

  const design = useDesign(s.connectionId, s.database, {
    onDone: async () => {
      if (!built) return;
      const name = built.table.name;
      if (s.name !== name)
        designerSaved(tab.id, { name }, [s.schema, name].filter(Boolean).join('.'));
      else await existing.refetch();
      reset();
    },
  });

  const engine = conn?.engine;
  const props = { draft: draft!, onChange: setDraft, engine };
  return (
    <DesignerShell
      title={
        s.name
          ? t('designer.tableTitle', { name: draft?.name || s.name })
          : t('designer.newTitle', { type: t('designer.kinds.table') })
      }
      subtitle={[conn?.name, s.database, s.schema].filter(Boolean).join(' · ')}
      dirty={dirty}
      canSave={Boolean(action) && !problems.length}
      onSave={() => action && void design.preview(action)}
      loading={!draft}
      error={existing.error}
    >
      {draft && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
            <label className="text-xs text-muted-foreground" htmlFor={`${tab.id}-name`}>
              {t('designer.tableName')}
            </label>
            <input
              id={`${tab.id}-name`}
              className="h-7 w-72 rounded-md border bg-background px-2 font-mono text-xs outline-none focus:border-ring"
              value={draft.name}
              autoFocus={!s.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </div>
          <Tabs
            value={active}
            onValueChange={(v) => setActive(v as typeof active)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <TabsList>
              {TABS.filter((k) => !(k === 'comment' && conn?.engine === 'sqlite')).map((k) => (
                <TabsTrigger key={k} value={k}>
                  {t(`designer.tabs.${k}`)}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="fields" className="flex flex-col">
              <FieldsTab {...props} caps={caps} />
            </TabsContent>
            <TabsContent value="indexes" className="flex flex-col">
              <IndexesTab {...props} />
            </TabsContent>
            <TabsContent value="foreignKeys" className="flex flex-col">
              <ForeignKeysTab {...props} />
            </TabsContent>
            <TabsContent value="uniques" className="flex flex-col">
              <IndexesTab {...props} uniques />
            </TabsContent>
            <TabsContent value="checks" className="flex flex-col">
              <ChecksTab {...props} />
            </TabsContent>
            <TabsContent value="triggers" className="overflow-auto">
              <TriggersTab
                draft={draft}
                exists={Boolean(s.name)}
                onOpen={(name) =>
                  openDesigner(s.connectionId, { ...path, type: 'trigger', name, parent: s.name })
                }
                onNew={() =>
                  openNewDesigner(s.connectionId, 'trigger', { ...path, parent: s.name })
                }
              />
            </TabsContent>
            <TabsContent value="options" className="overflow-auto">
              <OptionsTab {...props} />
            </TabsContent>
            <TabsContent value="comment">
              <CommentTab {...props} />
            </TabsContent>
            <TabsContent value="sql">
              {active === 'sql' && (
                <SqlPreviewPane
                  connectionId={s.connectionId}
                  database={s.database}
                  action={action}
                  problems={problems}
                />
              )}
            </TabsContent>
          </Tabs>
        </div>
      )}
      {design.dialog}
    </DesignerShell>
  );
}
