import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Select } from '@/components/ui/form';
import {
  useCapabilities,
  useConnections,
  useDatabases,
  useSchemas,
} from '@/features/connections/api';
import type { EndpointInit } from './store';

const SQL_ENGINES = new Set(['mysql', 'mariadb', 'postgres', 'mssql', 'oracle', 'sqlite']);

/** Connection → database → schema pickers; levels the engine lacks are hidden. */
export function EndpointPicker({
  value,
  onChange,
  writable,
  idPrefix,
}: {
  value: EndpointInit;
  onChange(v: EndpointInit): void;
  /** Only offer connections jobs may write to (not read-only). */
  writable?: boolean;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const conns = useConnections();
  const list = (conns.data?.connections ?? []).filter(
    (c) => SQL_ENGINES.has(c.engine) && (!writable || !c.readOnly),
  );
  const conn = list.find((c) => c.id === value.connectionId);
  const caps = useCapabilities(conn?.engine);
  const dbs = useDatabases(conn?.id ?? '', Boolean(conn && caps?.databases));
  const schemaDb = caps?.databases ? value.database : undefined;
  const schemas = useSchemas(
    conn?.id ?? '',
    schemaDb,
    Boolean(conn && caps?.schemas && (!caps.databases || value.database)),
  );

  // Pick sensible defaults: the connection's database, then the first schema.
  useEffect(() => {
    if (!conn || !caps) return;
    if (caps.databases && !value.database && dbs.data?.length) {
      const preferred =
        conn.database && dbs.data.includes(conn.database) ? conn.database : dbs.data[0];
      onChange({ ...value, database: preferred });
    } else if (caps.schemas && !value.schema && schemas.data?.length) {
      const preferred = ['public', 'dbo'].find((s) => schemas.data.includes(s)) ?? schemas.data[0];
      onChange({ ...value, schema: preferred });
    }
  }, [conn, caps, dbs.data, schemas.data, value, onChange]);

  return (
    <div className="space-y-2">
      <Field label={t('jobs.connection')} htmlFor={`${idPrefix}-conn`}>
        <Select
          id={`${idPrefix}-conn`}
          value={value.connectionId ?? ''}
          onChange={(e) => onChange({ connectionId: e.target.value || undefined })}
        >
          <option value="">{t('jobs.chooseConnection')}</option>
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.engine})
            </option>
          ))}
        </Select>
      </Field>
      {conn && caps?.databases && (
        <Field label={t('jobs.database')} htmlFor={`${idPrefix}-db`}>
          <Select
            id={`${idPrefix}-db`}
            value={value.database ?? ''}
            onChange={(e) =>
              onChange({ connectionId: conn.id, database: e.target.value || undefined })
            }
          >
            {!value.database && <option value="">{t('common.loading')}</option>}
            {dbs.data?.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {conn && caps?.schemas && (
        <Field label={t('jobs.schema')} htmlFor={`${idPrefix}-schema`}>
          <Select
            id={`${idPrefix}-schema`}
            value={value.schema ?? ''}
            onChange={(e) => onChange({ ...value, schema: e.target.value || undefined })}
          >
            {!value.schema && <option value="">{t('common.loading')}</option>}
            {schemas.data?.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </div>
  );
}
