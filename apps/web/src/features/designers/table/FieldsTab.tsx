import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DriverCapabilities, Engine } from '@dbstudio/shared';
import { CellCheck, CellNumber, CellText, RowsEditor, type RowColumn } from '../RowsEditor';
import { Field, formInput } from '../Shell';
import {
  isMysqlFamily,
  isSqlite,
  renameColumn,
  SCALED,
  SIZED,
  type DraftColumn,
  type TableDraft,
} from './model';

export function FieldsTab({
  draft,
  onChange,
  caps,
  engine,
}: {
  draft: TableDraft;
  onChange(d: TableDraft): void;
  caps: DriverCapabilities | undefined;
  engine: Engine | undefined;
}) {
  const { t } = useTranslation();
  const [sel, setSel] = useState(0);
  const pk = new Set(draft.primaryKey?.columns ?? []);
  const mysql = isMysqlFamily(engine);
  // SQLite has no column comments and supports stored and virtual generated columns.
  const sqlite = isSqlite(engine);
  const listId = `types-${engine}`;

  const setColumns = (columns: DraftColumn[]) => {
    const names = new Set(columns.map((c) => c.name));
    onChange({
      ...draft,
      columns,
      primaryKey: draft.primaryKey && {
        ...draft.primaryKey,
        columns: draft.primaryKey.columns.filter((c) => names.has(c)),
      },
    });
  };
  const togglePk = (name: string, on: boolean) => {
    const cols = (draft.primaryKey?.columns ?? []).filter((c) => c !== name);
    onChange({
      ...draft,
      columns: draft.columns.map((c) => (c.name === name && on ? { ...c, nullable: false } : c)),
      primaryKey: { ...draft.primaryKey, columns: on ? [...cols, name] : cols },
    });
  };

  const columns: RowColumn<DraftColumn>[] = [
    {
      key: 'name',
      header: t('designer.field.name'),
      width: '22%',
      render: (c, _u, i) => (
        <CellText
          label={t('designer.field.name')}
          value={c.name}
          mono
          onChange={(v) => onChange(renameColumn(draft, i, v))}
        />
      ),
    },
    {
      key: 'type',
      header: t('designer.field.type'),
      width: '18%',
      render: (c, u) => (
        <CellText
          label={t('designer.field.type')}
          value={c.dataType}
          list={listId}
          mono
          onChange={(v) => u({ dataType: v })}
        />
      ),
    },
    {
      key: 'length',
      header: t('designer.field.length'),
      width: '5.5rem',
      render: (c, u) => {
        const scaled = SCALED.test(c.dataType);
        return (
          <CellNumber
            label={t('designer.field.length')}
            value={scaled ? c.precision : c.length}
            disabled={!SIZED.test(c.dataType)}
            onChange={(v) => u(scaled ? { precision: v } : { length: v })}
          />
        );
      },
    },
    {
      key: 'scale',
      header: t('designer.field.scale'),
      width: '4.5rem',
      render: (c, u) => (
        <CellNumber
          label={t('designer.field.scale')}
          value={c.scale}
          disabled={!SCALED.test(c.dataType)}
          onChange={(v) => u({ scale: v })}
        />
      ),
    },
    {
      key: 'notNull',
      header: t('designer.field.notNull'),
      width: '4.5rem',
      render: (c, u) => (
        <CellCheck
          label={t('designer.field.notNull')}
          checked={!c.nullable}
          disabled={pk.has(c.name)}
          onChange={(v) => u({ nullable: !v })}
        />
      ),
    },
    {
      key: 'key',
      header: t('designer.field.key'),
      width: '3.5rem',
      render: (c) => (
        <CellCheck
          label={t('designer.field.key')}
          checked={pk.has(c.name)}
          onChange={(v) => togglePk(c.name, v)}
        />
      ),
    },
    {
      key: 'default',
      header: t('designer.field.default'),
      render: (c, u) => (
        <CellText
          label={t('designer.field.default')}
          value={c.defaultValue ?? ''}
          placeholder={c.nullable ? 'NULL' : ''}
          mono
          disabled={Boolean(c.generated)}
          onChange={(v) => u({ defaultValue: v === '' ? undefined : v })}
        />
      ),
    },
    ...(sqlite
      ? []
      : [
          {
            key: 'comment',
            header: t('designer.field.comment'),
            render: (c: DraftColumn, u: (p: Partial<DraftColumn>) => void) => (
              <CellText
                label={t('designer.field.comment')}
                value={c.comment}
                onChange={(v) => u({ comment: v || undefined })}
              />
            ),
          },
        ]),
  ];

  const cur = draft.columns[sel];
  const update = (patch: Partial<DraftColumn>) =>
    setColumns(draft.columns.map((c, i) => (i === sel ? { ...c, ...patch } : c)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <datalist id={listId}>
        {caps?.dataTypes.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      <RowsEditor
        label={t('designer.tabs.fields')}
        rows={draft.columns}
        columns={columns}
        onChange={setColumns}
        selected={sel}
        onSelect={setSel}
        newRow={() => ({
          name: '',
          dataType: mysql ? 'varchar' : 'text',
          length: mysql ? 255 : undefined,
          nullable: true,
        })}
      />
      {cur && (
        <div
          className="grid shrink-0 grid-cols-2 gap-x-6 gap-y-1.5 border-t bg-panel/50 p-3"
          aria-label={t('designer.field.properties')}
        >
          {mysql ? (
            <>
              <Field label={t('designer.field.autoIncrement')}>
                <input
                  type="checkbox"
                  aria-label={t('designer.field.autoIncrement')}
                  checked={Boolean(cur.autoIncrement)}
                  onChange={(e) => update({ autoIncrement: e.target.checked || undefined })}
                />
              </Field>
              <Field label={t('designer.field.unsigned')}>
                <input
                  type="checkbox"
                  aria-label={t('designer.field.unsigned')}
                  checked={Boolean(cur.unsigned)}
                  onChange={(e) => update({ unsigned: e.target.checked || undefined })}
                />
                <label className="ml-4 inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={Boolean(cur.zerofill)}
                    onChange={(e) => update({ zerofill: e.target.checked || undefined })}
                  />
                  {t('designer.field.zerofill')}
                </label>
              </Field>
              <Field label={t('designer.field.charset')}>
                <input
                  className={formInput}
                  value={cur.charset ?? ''}
                  onChange={(e) => update({ charset: e.target.value || undefined })}
                />
              </Field>
              <Field label={t('designer.field.collation')}>
                <input
                  className={formInput}
                  value={cur.collation ?? ''}
                  onChange={(e) => update({ collation: e.target.value || undefined })}
                />
              </Field>
              <Field label={t('designer.field.onUpdate')}>
                <input
                  className={formInput}
                  value={cur.onUpdate ?? ''}
                  placeholder="CURRENT_TIMESTAMP"
                  onChange={(e) => update({ onUpdate: e.target.value || undefined })}
                />
              </Field>
              <Field label={t('designer.field.enumValues')} hint={t('designer.field.enumHint')}>
                <input
                  className={formInput}
                  disabled={!/^(enum|set)$/i.test(cur.dataType)}
                  value={(cur.enumValues ?? []).join(', ')}
                  onChange={(e) =>
                    update({
                      enumValues: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </Field>
            </>
          ) : (
            <>
              <Field label={t('designer.field.identity')}>
                <select
                  className={formInput}
                  aria-label={t('designer.field.identity')}
                  value={cur.identity ?? ''}
                  onChange={(e) =>
                    update({ identity: (e.target.value || undefined) as DraftColumn['identity'] })
                  }
                >
                  <option value="">{t('designer.field.identityNone')}</option>
                  <option value="byDefault">GENERATED BY DEFAULT</option>
                  <option value="always">GENERATED ALWAYS</option>
                </select>
              </Field>
              <Field label={t('designer.field.collation')}>
                <input
                  className={formInput}
                  value={cur.collation ?? ''}
                  onChange={(e) => update({ collation: e.target.value || undefined })}
                />
              </Field>
            </>
          )}
          <Field label={t('designer.field.generated')} hint={t('designer.field.generatedHint')}>
            <input
              className={`${formInput} font-mono`}
              aria-label={t('designer.field.generated')}
              value={cur.generated?.expression ?? ''}
              onChange={(e) =>
                update({
                  generated: e.target.value
                    ? {
                        expression: e.target.value,
                        stored: cur.generated?.stored ?? !(mysql || sqlite),
                      }
                    : undefined,
                })
              }
            />
          </Field>
          <Field label={t('designer.field.stored')}>
            <input
              type="checkbox"
              disabled={!cur.generated || !(mysql || sqlite)}
              checked={Boolean(cur.generated?.stored)}
              onChange={(e) =>
                cur.generated &&
                update({ generated: { ...cur.generated, stored: e.target.checked } })
              }
            />
          </Field>
        </div>
      )}
    </div>
  );
}
