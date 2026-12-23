import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CheckDef, Engine, FkAction, ForeignKeyDef, IndexDef } from '@dbstudio/shared';
import {
  CellCheck,
  CellColumns,
  CellSelect,
  CellText,
  RowsEditor,
  type RowColumn,
} from '../RowsEditor';
import { isMysqlFamily, isSqlite, type TableDraft } from './model';

type Props = { draft: TableDraft; onChange(d: TableDraft): void; engine: Engine | undefined };

const colNames = (cols: IndexDef['columns']) =>
  cols.map((c) => (c.order === 'desc' ? `${c.name} DESC` : c.name));
const parseCols = (names: string[]): IndexDef['columns'] =>
  names.map((n) => {
    const m = /^(.*?)\s+(asc|desc)$/i.exec(n);
    return m ? { name: m[1]!, order: m[2]!.toLowerCase() as 'asc' | 'desc' } : { name: n };
  });

/** Indexes (unique = false/true) and Uniques tabs share this editor. */
export function IndexesTab({ draft, onChange, engine, uniques }: Props & { uniques?: boolean }) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(-1);
  const key = uniques ? 'uniques' : 'indexes';
  const rows = draft[key];
  const names = draft.columns.map((c) => c.name);
  const mysql = isMysqlFamily(engine);
  const methods = mysql
    ? ['', 'BTREE', 'HASH', 'FULLTEXT', 'SPATIAL']
    : ['', 'btree', 'hash', 'gin', 'gist', 'brin', 'spgist'];
  const columns: RowColumn<IndexDef>[] = [
    {
      key: 'name',
      header: t('designer.index.name'),
      width: '25%',
      render: (r, u) => (
        <CellText
          label={t('designer.index.name')}
          value={r.name}
          mono
          onChange={(v) => u({ name: v })}
        />
      ),
    },
    {
      key: 'columns',
      header: t('designer.index.columns'),
      render: (r, u) => (
        <CellColumns
          label={t('designer.index.columns')}
          value={colNames(r.columns)}
          columns={names}
          onChange={(v) => u({ columns: parseCols(v) })}
        />
      ),
    },
  ];
  if (!uniques) {
    columns.push(
      {
        key: 'unique',
        header: t('designer.index.unique'),
        width: '4rem',
        render: (r, u) => (
          <CellCheck
            label={t('designer.index.unique')}
            checked={r.unique}
            onChange={(v) => u({ unique: v })}
          />
        ),
      },
      ...(isSqlite(engine)
        ? []
        : ([
            {
              key: 'method',
              header: t('designer.index.method'),
              width: '7rem',
              render: (r, u) => (
                <CellSelect
                  label={t('designer.index.method')}
                  value={r.method ?? ''}
                  options={methods}
                  onChange={(v) => u({ method: v || undefined })}
                />
              ),
            },
          ] as RowColumn<IndexDef>[])),
    );
    if (!mysql)
      columns.push({
        key: 'where',
        header: t('designer.index.where'),
        width: '20%',
        render: (r, u) => (
          <CellText
            label={t('designer.index.where')}
            value={r.where}
            mono
            onChange={(v) => u({ where: v || undefined })}
          />
        ),
      });
  }
  columns.push({
    key: 'comment',
    header: t('designer.field.comment'),
    width: '18%',
    render: (r, u) => (
      <CellText
        label={t('designer.field.comment')}
        value={r.comment}
        onChange={(v) => u({ comment: v || undefined })}
      />
    ),
  });
  return (
    <RowsEditor
      label={t(`designer.tabs.${key}`)}
      rows={rows}
      columns={columns}
      reorder={false}
      selected={sel}
      onSelect={setSel}
      onChange={(next) => onChange({ ...draft, [key]: next })}
      newRow={() => ({
        name: `${uniques ? 'uq' : 'ix'}_${draft.name || 'table'}_${rows.length + 1}`,
        columns: [{ name: names[0] ?? '' }],
        unique: Boolean(uniques),
      })}
    />
  );
}

const FK_ACTIONS: FkAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'];

export function ForeignKeysTab({ draft, onChange, engine }: Props) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(-1);
  const names = draft.columns.map((c) => c.name);
  const mysql = isMysqlFamily(engine);
  const columns: RowColumn<ForeignKeyDef>[] = [
    {
      key: 'name',
      header: t('designer.fk.name'),
      width: '18%',
      render: (r, u) => (
        <CellText
          label={t('designer.fk.name')}
          value={r.name}
          mono
          onChange={(v) => u({ name: v })}
        />
      ),
    },
    {
      key: 'columns',
      header: t('designer.fk.columns'),
      render: (r, u) => (
        <CellColumns
          label={t('designer.fk.columns')}
          value={r.columns}
          columns={names}
          onChange={(v) => u({ columns: v })}
        />
      ),
    },
    ...(mysql
      ? []
      : [
          {
            key: 'refSchema',
            header: t('designer.fk.refSchema'),
            width: '10%',
            render: (r: ForeignKeyDef, u: (p: Partial<ForeignKeyDef>) => void) => (
              <CellText
                label={t('designer.fk.refSchema')}
                value={r.refSchema}
                mono
                onChange={(v) => u({ refSchema: v || undefined })}
              />
            ),
          },
        ]),
    {
      key: 'refTable',
      header: t('designer.fk.refTable'),
      width: '15%',
      render: (r, u) => (
        <CellText
          label={t('designer.fk.refTable')}
          value={r.refTable}
          mono
          onChange={(v) => u({ refTable: v })}
        />
      ),
    },
    {
      key: 'refColumns',
      header: t('designer.fk.refColumns'),
      width: '15%',
      render: (r, u) => (
        <CellColumns
          label={t('designer.fk.refColumns')}
          value={r.refColumns}
          columns={[]}
          onChange={(v) => u({ refColumns: v })}
        />
      ),
    },
    {
      key: 'onUpdate',
      header: t('designer.fk.onUpdate'),
      width: '8rem',
      render: (r, u) => (
        <CellSelect
          label={t('designer.fk.onUpdate')}
          value={r.onUpdate ?? 'NO ACTION'}
          options={FK_ACTIONS}
          onChange={(v) => u({ onUpdate: v })}
        />
      ),
    },
    {
      key: 'onDelete',
      header: t('designer.fk.onDelete'),
      width: '8rem',
      render: (r, u) => (
        <CellSelect
          label={t('designer.fk.onDelete')}
          value={r.onDelete ?? 'NO ACTION'}
          options={FK_ACTIONS}
          onChange={(v) => u({ onDelete: v })}
        />
      ),
    },
  ];
  return (
    <RowsEditor
      label={t('designer.tabs.foreignKeys')}
      rows={draft.foreignKeys}
      columns={columns}
      reorder={false}
      selected={sel}
      onSelect={setSel}
      onChange={(foreignKeys) => onChange({ ...draft, foreignKeys })}
      newRow={() => ({
        name: `fk_${draft.name || 'table'}_${draft.foreignKeys.length + 1}`,
        columns: [],
        refTable: '',
        refColumns: [],
      })}
    />
  );
}

export function ChecksTab({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(-1);
  const columns: RowColumn<CheckDef>[] = [
    {
      key: 'name',
      header: t('designer.check.name'),
      width: '25%',
      render: (r, u) => (
        <CellText
          label={t('designer.check.name')}
          value={r.name}
          mono
          onChange={(v) => u({ name: v })}
        />
      ),
    },
    {
      key: 'expression',
      header: t('designer.check.expression'),
      render: (r, u) => (
        <CellText
          label={t('designer.check.expression')}
          value={r.expression}
          mono
          onChange={(v) => u({ expression: v })}
        />
      ),
    },
  ];
  return (
    <RowsEditor
      label={t('designer.tabs.checks')}
      rows={draft.checks}
      columns={columns}
      reorder={false}
      selected={sel}
      onSelect={setSel}
      onChange={(checks) => onChange({ ...draft, checks })}
      newRow={() => ({
        name: `ck_${draft.name || 'table'}_${draft.checks.length + 1}`,
        expression: '',
      })}
    />
  );
}
