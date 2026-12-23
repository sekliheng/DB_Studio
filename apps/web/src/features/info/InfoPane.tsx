import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ENGINE_LABELS, type ObjectSummary, type PublicConnection } from '@dbstudio/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CodeBlock } from '@/components/CodeBlock';
import { EngineBadge } from '@/components/EngineBadge';
import { ErrorBox } from '@/components/ErrorBox';
import { formatBytes, formatCount, formatDuration } from '@/lib/format';
import { useNavigator } from '@/stores/navigator';
import {
  useConnection,
  useDatabases,
  useDDL,
  useServerInfo,
  useTableStructure,
} from '@/features/connections/api';
import { OBJECT_ICONS } from '@/features/navigator/icons';
import { objectTypeLabel } from '@/features/navigator/actions';
import { productionNoteClass } from '@/lib/production';
import { cn } from '@/lib/utils';

function Props({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
      {rows
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

export function InfoPane() {
  const { t } = useTranslation();
  const selection = useNavigator((s) => s.selection);
  const conn = useConnection(selection?.connectionId);

  return (
    <aside className="flex h-full flex-col bg-panel" aria-label={t('infoPane.title')}>
      <div className="flex h-9 shrink-0 items-center border-b px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t('infoPane.title')}
      </div>
      {!selection || !conn ? (
        <div className="p-4 text-xs text-muted-foreground">{t('infoPane.empty')}</div>
      ) : selection.kind === 'object' ? (
        <ObjectInfo conn={conn} object={selection.object} />
      ) : (
        <ConnectionInfo conn={conn} />
      )}
    </aside>
  );
}

function ConnectionInfo({ conn }: { conn: PublicConnection }) {
  const { t } = useTranslation();
  const open = Boolean(useDatabases(conn.id, false).data);
  const info = useServerInfo(conn.id, open);
  const s = info.data?.server;
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto p-3" data-testid="connection-info">
      <div className="flex items-center gap-2">
        <EngineBadge engine={conn.engine} size="lg" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{conn.name}</div>
          <div className="text-xs text-muted-foreground">{ENGINE_LABELS[conn.engine]}</div>
        </div>
      </div>
      {conn.isProduction && (
        <div className={cn('rounded border px-2 py-1 text-xs', productionNoteClass)}>
          {t('info.productionNote')}
        </div>
      )}
      <Props
        rows={[
          [t('connection.host'), conn.host && `${conn.host}${conn.port ? `:${conn.port}` : ''}`],
          [t('connection.filePath'), conn.filePath],
          [t('connection.username'), conn.username],
          [t('connection.database'), conn.database],
          [t('info.ssl'), conn.ssl.mode !== 'disable' ? conn.ssl.mode : undefined],
          [
            t('info.ssh'),
            conn.ssh.enabled ? `${conn.ssh.username}@${conn.ssh.host}:${conn.ssh.port}` : undefined,
          ],
          [t('connection.readOnly'), conn.readOnly ? t('common.yes') : undefined],
        ]}
      />
      <div>
        <h3 className="mb-2 text-xs font-semibold">{t('info.server')}</h3>
        {!open ? (
          <p className="text-xs text-muted-foreground">{t('info.openToSee')}</p>
        ) : info.error ? (
          <ErrorBox error={info.error} />
        ) : s ? (
          <Props
            rows={[
              [t('info.version'), s.version],
              [t('info.uptime'), formatDuration(s.uptimeSeconds)],
              [t('info.charset'), s.charset],
              [t('info.collation'), s.collation],
              [t('info.currentUser'), s.currentUser],
              ...Object.entries(s.extra ?? {}).map(([k, v]) => [k, String(v)] as [string, string]),
            ]}
          />
        ) : (
          <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
        )}
      </div>
    </div>
  );
}

function ObjectInfo({ conn, object }: { conn: PublicConnection; object: ObjectSummary }) {
  const { t } = useTranslation();
  const Icon = OBJECT_ICONS[object.type];
  const isTable = object.type === 'table';
  const ddl = useDDL(conn.id, object);
  const structure = useTableStructure(conn.id, isTable ? object : undefined);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Icon className="size-4 text-muted-foreground" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold" data-testid="info-object-name">
            {object.name}
          </div>
          <div className="text-[11px] text-muted-foreground">{objectTypeLabel(object.type)}</div>
        </div>
      </div>
      <Tabs defaultValue="ddl" className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="general">{t('info.general')}</TabsTrigger>
          {isTable && <TabsTrigger value="columns">{t('info.columns')}</TabsTrigger>}
          <TabsTrigger value="ddl">{t('info.ddl')}</TabsTrigger>
        </TabsList>
        <TabsContent value="general" className="overflow-auto p-3">
          <Props
            rows={[
              [t('info.name'), object.name],
              [t('info.type'), objectTypeLabel(object.type)],
              [t('connection.database'), object.database],
              [t('info.schema'), object.schema],
              [t('info.table'), object.parent],
              [t('info.arguments'), object.signature],
              [t('info.rows'), formatCount(object.rowCount)],
              [t('info.size'), formatBytes(object.sizeBytes)],
              [t('info.engine'), object.engine],
              [t('info.comment'), object.comment],
              [t('info.created'), object.createdAt],
              [t('info.updated'), object.updatedAt],
            ]}
          />
        </TabsContent>
        {isTable && (
          <TabsContent value="columns" className="overflow-auto">
            {structure.error ? (
              <ErrorBox error={structure.error} className="m-3" />
            ) : (
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-1 font-medium">{t('info.name')}</th>
                    <th className="px-1 py-1 font-medium">{t('info.type')}</th>
                    <th className="px-1 py-1 font-medium">{t('info.null')}</th>
                  </tr>
                </thead>
                <tbody>
                  {structure.data?.columns.map((c) => (
                    <tr key={c.name} className="border-t">
                      <td className="px-3 py-1">
                        {structure.data?.primaryKey?.columns.includes(c.name) && (
                          <span className="mr-1 text-amber-500">🔑</span>
                        )}
                        {c.name}
                      </td>
                      <td className="px-1 py-1 font-mono text-[11px]">
                        {c.dataType}
                        {c.length != null
                          ? `(${c.length})`
                          : c.precision != null
                            ? `(${c.precision}${c.scale != null ? `,${c.scale}` : ''})`
                            : ''}
                      </td>
                      <td className="px-1 py-1">{c.nullable ? t('common.yes') : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TabsContent>
        )}
        <TabsContent value="ddl" className="flex min-h-0 flex-col">
          {ddl.error ? (
            <ErrorBox error={ddl.error} className="m-3" />
          ) : ddl.data ? (
            <CodeBlock code={ddl.data} className="min-h-0 flex-1" />
          ) : (
            <p className="p-3 text-xs text-muted-foreground">{t('common.loading')}</p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
