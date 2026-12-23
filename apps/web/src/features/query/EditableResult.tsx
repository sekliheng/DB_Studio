import { useState } from 'react';
import type { Dialect, SelectSource } from '@dbstudio/sql-tools';
import { ErrorBox } from '@/components/ErrorBox';
import { useMe } from '@/features/auth/hooks';
import { useConnection, useTableStructure } from '@/features/connections/api';
import { keyColumns } from '@/features/data/columns';
import {
  TableEditor,
  type ReadOnlyReason,
  type TableEditorProps,
  type TableEditorView,
} from '@/features/data/TableEditor';
import type { ResultSet } from './runtime';
import { sourceTable } from './edit-source';
import { runSql, type SessionTarget } from './runner';

interface Props {
  tabId: string;
  result: ResultSet;
  source: SelectSource;
  target: SessionTarget;
  dialect: Dialect;
  toolbarEnd: React.ReactNode;
  pasteRequest?: TableEditorProps['pasteRequest'];
}

/**
 * A single-table SELECT result, edited like table data. Changes go through the same preview
 * and transaction as the data tab, on a session of its own (not the editor's transaction).
 */
export function EditableResult(p: Props) {
  const table = sourceTable(p.source, p.target, p.dialect);
  const structure = useTableStructure(p.target.connectionId, table);
  const conn = useConnection(p.target.connectionId);
  const me = useMe();
  const [view, setView] = useState<TableEditorView>({});
  const names = p.result.columns.map((c) => c.name);
  const duplicate = new Set(names).size !== names.length;
  const keys = duplicate ? undefined : keyColumns(structure.data, names);
  const reason: ReadOnlyReason | undefined = conn?.readOnly
    ? 'readOnlyConnection'
    : me.data?.role === 'viewer'
      ? 'viewer'
      : structure.data && !keys
        ? 'noKey'
        : undefined;

  return (
    <div className="flex h-full flex-col">
      <ErrorBox error={structure.error} className="m-2" />
      <div className="min-h-0 flex-1">
        <TableEditor
          editKey={`${p.tabId}:result:${p.result.index}`}
          widthScope={`${p.target.connectionId}:${table.database ?? ''}:${table.schema ?? ''}:${table.name}`}
          target={{
            connectionId: p.target.connectionId,
            table,
            sessionKey: `${p.tabId}:edit`,
            keyColumns: keys,
          }}
          resultColumns={p.result.columns}
          baseRows={p.result.rows}
          structure={structure.data}
          readOnlyReason={reason}
          view={view}
          onViewChange={setView}
          // Show the database's values (defaults, triggers) by running the SELECT again.
          onApplied={() => runSql(p.tabId, p.target, p.result.sql)}
          trailing={p.toolbarEnd}
          pasteRequest={p.pasteRequest}
        />
      </div>
    </div>
  );
}
