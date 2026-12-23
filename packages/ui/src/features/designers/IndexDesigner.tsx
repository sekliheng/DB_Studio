import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { IndexDef } from '@dbstudio/shared';
import { useConnection, useTableStructure } from '@/features/connections/api';
import { useWorkspace } from '@/stores/workspace';
import { openDesigner } from './actions';
import { CellColumns } from './RowsEditor';
import { DesignerShell, Field, formInput } from './Shell';
import type { DesignAction, WorkspaceTabLike } from './types';
import { useDesign } from './useDesign';
import { useDraft } from './useDraft';

interface IndexDraft extends IndexDef {
  table: string;
}

/** New index on a table. Existing indexes are edited in the table designer's Indexes tab. */
export function IndexDesigner({ tab }: WorkspaceTabLike) {
  const { t } = useTranslation();
  const s = tab.state;
  const conn = useConnection(s.connectionId);
  const mysql = conn?.engine === 'mysql' || conn?.engine === 'mariadb';
  const initial = useMemo<IndexDraft>(
    () => ({ table: s.parent ?? '', name: '', columns: [], unique: false }),
    [s.parent],
  );
  const { draft, setDraft, dirty } = useDraft<IndexDraft>(tab.id, initial);
  const table = useTableStructure(
    s.connectionId,
    draft?.table ? { database: s.database, schema: s.schema, name: draft.table } : undefined,
  );
  const columns = table.data?.columns.map((c) => c.name) ?? [];
  const problems = !draft
    ? []
    : [
        !draft.name.trim() && 'nameRequired',
        !draft.table.trim() && 'tableRequired',
        !draft.columns.length && 'columnsRequired',
      ].filter((x): x is string => Boolean(x));
  const { table: tableName, ...index } = draft ?? initial;
  const action: DesignAction | null =
    dirty && !problems.length
      ? {
          kind: 'createIndex',
          table: { database: s.database, schema: s.schema, name: tableName },
          index,
        }
      : null;
  const design = useDesign(s.connectionId, s.database, {
    onDone: () => {
      // The index now lives in its table: show it there.
      useWorkspace.getState().closeTab(tab.id);
      openDesigner(s.connectionId, {
        type: 'table',
        database: s.database,
        schema: s.schema,
        name: tableName,
      });
    },
  });
  const set = (p: Partial<IndexDraft>) => draft && setDraft({ ...draft, ...p });
  return (
    <DesignerShell
      title={t('designer.newTitle', { type: t('designer.kinds.index') })}
      subtitle={[conn?.name, s.database, s.schema].filter(Boolean).join(' · ')}
      dirty={dirty}
      canSave={Boolean(action)}
      onSave={() => action && void design.preview(action)}
      loading={!draft}
    >
      {draft && (
        <div className="max-w-2xl space-y-2 p-4">
          <Field label={t('designer.index.table')}>
            <input
              aria-label={t('designer.index.table')}
              className={`${formInput} font-mono`}
              value={draft.table}
              onChange={(e) => set({ table: e.target.value })}
            />
          </Field>
          <Field label={t('designer.index.name')}>
            <input
              aria-label={t('designer.index.name')}
              className={`${formInput} font-mono`}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          <Field label={t('designer.index.columns')} hint={columns.join(', ')}>
            <div className="rounded-md border">
              <CellColumns
                label={t('designer.index.columns')}
                value={draft.columns.map((c) => c.name)}
                columns={columns}
                onChange={(v) => set({ columns: v.map((name) => ({ name })) })}
              />
            </div>
          </Field>
          <Field label={t('designer.index.unique')}>
            <input
              type="checkbox"
              aria-label={t('designer.index.unique')}
              checked={draft.unique}
              onChange={(e) => set({ unique: e.target.checked })}
            />
          </Field>
          <Field label={t('designer.index.method')}>
            <select
              className={formInput}
              value={draft.method ?? ''}
              onChange={(e) => set({ method: e.target.value || undefined })}
            >
              {(mysql
                ? ['', 'BTREE', 'HASH', 'FULLTEXT', 'SPATIAL']
                : ['', 'btree', 'hash', 'gin', 'gist', 'brin']
              ).map((m) => (
                <option key={m} value={m}>
                  {m || t('designer.options.default')}
                </option>
              ))}
            </select>
          </Field>
          {!mysql && (
            <Field label={t('designer.index.where')}>
              <input
                className={`${formInput} font-mono`}
                value={draft.where ?? ''}
                onChange={(e) => set({ where: e.target.value || undefined })}
              />
            </Field>
          )}
        </div>
      )}
      {design.dialog}
    </DesignerShell>
  );
}
