import { OBJECT_DRAG_TYPE } from '@/features/query/builder/drag';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Copy,
  Database,
  FileCode2,
  Folder,
  FolderOpen,
  KeyRound,
  Layers,
  List,
  Pencil,
  Plug,
  RefreshCw,
  Share2,
  Trash2,
  Unplug,
  CopyPlus,
  Info,
  SquarePen,
  Sheet,
  SquareTerminal,
  PencilRuler,
  Plus,
  TextCursorInput,
  Eraser,
} from 'lucide-react';
import type {
  DriverCapabilities,
  ObjectPath,
  ObjectSummary,
  ObjectType,
  PublicConnection,
} from '@dbstudio/shared';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataMenuItems } from '@/features/jobs/NavigatorItems';
import { openMonitor } from '@/features/monitor/actions';
import { EngineBadge } from '@/components/EngineBadge';
import { ApiRequestError } from '@/lib/api';
import { useNavigator } from '@/stores/navigator';
import {
  useCapabilities,
  useCloseConnection,
  useDatabases,
  useDeleteConnection,
  useDuplicateConnection,
  useObjects,
  useSchemas,
} from '@/features/connections/api';
import { OBJECT_ICONS } from './icons';
import { TreeMessage, TreeRow } from './TreeRow';
import {
  DATA_OBJECT_TYPES,
  copyDDL,
  copyText,
  objectTypeLabel,
  openObjectList,
  openTableData,
} from './actions';
import { openQueryTab } from '@/features/query/actions';
import { collectionTabId, openCollection } from '@/features/mongo/actions';
import { useChange } from '@/features/nosql/useChange';
import { useWorkspace } from '@/stores/workspace';
import { CollectionMenuItems, NewCollection } from '@/features/mongo/NavigatorItems';
import { openRedis } from '@/features/redis/actions';
import { designerKindFor, openDesigner, openNewDesigner } from '@/features/designers/actions';
import { useObjectCommands } from '@/features/designers/ObjectCommands';
import { hasRole } from '@dbstudio/shared';
import { useMe } from '@/features/auth/hooks';
import { useCanShare } from '@/features/sharing/api';

/** Can the current user change objects on this connection? */
function useCanDesign(conn: PublicConnection): boolean {
  const { data: me } = useMe();
  return Boolean(me && hasRole(me.role, 'developer') && !conn.readOnly);
}

/** Object types that can be renamed from the navigator. */
const RENAMABLE: ObjectType[] = [
  'table',
  'view',
  'materializedView',
  'sequence',
  'index',
  'function',
  'procedure',
  'event',
];

function matches(filter: string, name: string): boolean {
  return !filter || name.toLowerCase().includes(filter.toLowerCase());
}

function ErrorLine({
  depth,
  error,
  connectionId,
  onRetry,
}: {
  depth: number;
  error: unknown;
  connectionId: string;
  onRetry(): void;
}) {
  const { t } = useTranslation();
  const setDialog = useNavigator((s) => s.setDialog);
  if (error instanceof ApiRequestError && error.code === 'PASSWORD_REQUIRED') {
    return (
      <TreeMessage depth={depth}>
        <KeyRound className="size-3" />
        <button
          type="button"
          className="text-primary hover:underline"
          onClick={() => setDialog({ kind: 'password', id: connectionId })}
        >
          {t('navigator.enterPassword')}
        </button>
      </TreeMessage>
    );
  }
  return (
    <TreeMessage depth={depth} tone="error">
      <span className="truncate" title={(error as Error).message}>
        {(error as Error).message}
      </span>
      <button type="button" className="shrink-0 text-primary hover:underline" onClick={onRetry}>
        {t('common.retry')}
      </button>
    </TreeMessage>
  );
}

/* ---------------- connection ---------------- */

export function ConnectionNode({
  conn,
  depth,
  drag,
}: {
  conn: PublicConnection;
  depth: number;
  drag: NonNullable<Parameters<typeof TreeRow>[0]['drag']>;
}) {
  const { t } = useTranslation();
  const nodeId = `c:${conn.id}`;
  const expanded = useNavigator((s) => Boolean(s.expanded[nodeId]));
  const { toggle, select, setDialog } = useNavigator.getState();
  const caps = useCapabilities(conn.engine);
  const dbs = useDatabases(conn.id, expanded);
  // Engines without databases (Oracle) list their schemas right under the connection.
  const topSchemas = useSchemas(
    conn.id,
    undefined,
    expanded && caps?.databases === false && caps.schemas,
  );
  const close = useCloseConnection();
  const del = useDeleteConnection();
  const dup = useDuplicateConnection();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isOpen = Boolean(dbs.data);
  const owner = conn.access === 'owner';
  const canEdit = owner || conn.access === 'edit';
  const canShare = useCanShare();

  const closeConnection = () => {
    toggle(nodeId, false);
    close.mutate(conn.id);
  };

  return (
    <>
      <TreeRow
        nodeId={nodeId}
        depth={depth}
        expandable
        loading={dbs.isFetching && !dbs.data}
        band={conn.isProduction ? '#dc2626' : conn.color}
        icon={<EngineBadge engine={conn.engine} className={isOpen ? '' : 'opacity-60 grayscale'} />}
        label={<span className={isOpen ? 'font-medium' : ''}>{conn.name}</span>}
        title={`${conn.name} — ${conn.username ? `${conn.username}@` : ''}${conn.host ?? conn.filePath ?? ''}${conn.port ? `:${conn.port}` : ''}${conn.ownerName ? ` — ${t('navigator.sharedBy', { name: conn.ownerName })}` : ''}`}
        suffix={
          <>
            {conn.isProduction && (
              <span className="rounded bg-red-600 px-1 text-[9px] font-bold text-white">
                {t('navigator.prod')}
              </span>
            )}
            {conn.readOnly && (
              <span className="rounded border px-1 text-[9px] text-muted-foreground">
                {t('navigator.ro')}
              </span>
            )}
          </>
        }
        onSelect={() => select(nodeId, { kind: 'connection', connectionId: conn.id })}
        onActivate={() => toggle(nodeId)}
        drag={drag}
        menu={
          <>
            {isOpen ? (
              <ContextMenuItem onSelect={closeConnection}>
                <Unplug /> {t('navigator.closeConnection')}
              </ContextMenuItem>
            ) : (
              <ContextMenuItem onSelect={() => toggle(nodeId, true)}>
                <Plug /> {t('navigator.openConnection')}
              </ContextMenuItem>
            )}
            {caps?.kind === 'sql' && (
              <ContextMenuItem
                onSelect={() =>
                  openQueryTab({ connectionId: conn.id, database: conn.database ?? undefined })
                }
              >
                <SquarePen /> {t('navigator.newQuery')}
              </ContextMenuItem>
            )}
            {(caps?.processList || caps?.serverVariables) && (
              <ContextMenuItem onSelect={() => openMonitor(conn.id, conn.name)}>
                <Activity /> {t('monitor.menu')}
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            {canEdit && (
              <ContextMenuItem onSelect={() => setDialog({ kind: 'connection', id: conn.id })}>
                <Pencil /> {t('navigator.editConnection')}
              </ContextMenuItem>
            )}
            {owner && canShare && (
              <ContextMenuItem onSelect={() => setDialog({ kind: 'share', id: conn.id })}>
                <Share2 /> {t('navigator.shareConnection')}
              </ContextMenuItem>
            )}
            <ContextMenuItem onSelect={() => dup.mutate(conn.id)}>
              <CopyPlus /> {t('navigator.duplicateConnection')}
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => select(nodeId, { kind: 'connection', connectionId: conn.id })}
            >
              <Info /> {t('navigator.connectionInfo')}
            </ContextMenuItem>
            <ContextMenuItem disabled={!isOpen} onSelect={() => void dbs.refetch()}>
              <RefreshCw /> {t('common.refresh')}
            </ContextMenuItem>
            {owner && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem destructive onSelect={() => setConfirmDelete(true)}>
                  <Trash2 /> {t('navigator.deleteConnection')}
                </ContextMenuItem>
              </>
            )}
          </>
        }
      >
        {dbs.error ? (
          <ErrorLine
            depth={depth + 1}
            error={dbs.error}
            connectionId={conn.id}
            onRetry={() => void dbs.refetch()}
          />
        ) : (
          caps &&
          dbs.data && (
            <>
              {dbs.data.map((db) => (
                <DatabaseNode key={db} conn={conn} caps={caps} database={db} depth={depth + 1} />
              ))}
              {topSchemas.error && (
                <ErrorLine
                  depth={depth + 1}
                  error={topSchemas.error}
                  connectionId={conn.id}
                  onRetry={() => void topSchemas.refetch()}
                />
              )}
              {topSchemas.data?.map((schema) => (
                <SchemaNode
                  key={schema}
                  conn={conn}
                  caps={caps}
                  schema={schema}
                  depth={depth + 1}
                />
              ))}
              {caps.serverObjectTypes.map((type) => (
                <FolderNode
                  key={type}
                  conn={conn}
                  parentId={nodeId}
                  path={{}}
                  type={type}
                  depth={depth + 1}
                />
              ))}
            </>
          )
        )}
      </TreeRow>
      {confirmDelete && (
        <ConfirmDialog
          title={t('navigator.deleteConnection')}
          confirmLabel={t('common.delete')}
          destructive
          pending={del.isPending}
          error={del.error}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => del.mutate(conn.id, { onSuccess: () => setConfirmDelete(false) })}
        >
          <p>{t('navigator.deleteConnectionConfirm', { name: conn.name })}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/* ---------------- database / schema ---------------- */

function DatabaseNode({
  conn,
  caps,
  database,
  depth,
}: {
  conn: PublicConnection;
  caps: DriverCapabilities;
  database: string;
  depth: number;
}) {
  const { t } = useTranslation();
  const nodeId = `c:${conn.id}/d:${database}`;
  const expanded = useNavigator((s) => Boolean(s.expanded[nodeId]));
  const select = useNavigator((s) => s.select);
  const schemas = useSchemas(conn.id, database, expanded && caps.schemas);
  const qc = useQueryClient();
  const isDefault = conn.database === database;
  const canDesign = useCanDesign(conn);
  const keyValue = caps.kind === 'keyValue';
  const openKeys = (view?: 'browser' | 'console') => openRedis(conn.id, conn.name, database, view);

  return (
    <TreeRow
      nodeId={nodeId}
      depth={depth}
      expandable={!keyValue}
      onActivate={keyValue ? () => openKeys() : undefined}
      loading={schemas.isFetching && !schemas.data}
      icon={<Database />}
      label={<span className={isDefault ? 'font-medium' : ''}>{database}</span>}
      onSelect={() =>
        select(nodeId, { kind: 'database', connectionId: conn.id, path: { database } })
      }
      menu={
        <>
          {caps.kind === 'sql' && (
            <ContextMenuItem onSelect={() => openQueryTab({ connectionId: conn.id, database })}>
              <SquarePen /> {t('navigator.newQuery')}
            </ContextMenuItem>
          )}
          {caps.kind === 'sql' && !caps.schemas && canDesign && (
            <ContextMenuItem onSelect={() => openNewDesigner(conn.id, 'table', { database })}>
              <Plus /> {t('navigator.newObject', { type: t('designer.kinds.table') })}
            </ContextMenuItem>
          )}
          {keyValue && (
            <>
              <ContextMenuItem onSelect={() => openKeys('browser')}>
                <KeyRound /> {t('redis.openKeys')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => openKeys('console')}>
                <SquareTerminal /> {t('redis.openConsole')}
              </ContextMenuItem>
            </>
          )}
          <ContextMenuItem onSelect={() => void copyText(database, t('navigator.nameCopied'))}>
            <Copy /> {t('navigator.copyName')}
          </ContextMenuItem>
          {caps.kind === 'sql' && !caps.schemas && (
            <DataMenuItems connectionId={conn.id} database={database} canWrite={canDesign} />
          )}
          <ContextMenuItem
            onSelect={() => void qc.invalidateQueries({ queryKey: ['meta', conn.id] })}
          >
            <RefreshCw /> {t('common.refresh')}
          </ContextMenuItem>
        </>
      }
    >
      {caps.schemas ? (
        schemas.error ? (
          <ErrorLine
            depth={depth + 1}
            error={schemas.error}
            connectionId={conn.id}
            onRetry={() => void schemas.refetch()}
          />
        ) : (
          schemas.data?.map((schema) => (
            <SchemaNode
              key={schema}
              conn={conn}
              caps={caps}
              database={database}
              schema={schema}
              depth={depth + 1}
            />
          ))
        )
      ) : (
        <Folders conn={conn} caps={caps} parentId={nodeId} path={{ database }} depth={depth + 1} />
      )}
    </TreeRow>
  );
}

function SchemaNode({
  conn,
  caps,
  database,
  schema,
  depth,
}: {
  conn: PublicConnection;
  caps: DriverCapabilities;
  database?: string;
  schema: string;
  depth: number;
}) {
  const { t } = useTranslation();
  const nodeId = database ? `c:${conn.id}/d:${database}/s:${schema}` : `c:${conn.id}/s:${schema}`;
  const select = useNavigator((s) => s.select);
  const canDesign = useCanDesign(conn) && caps.kind === 'sql';
  return (
    <TreeRow
      nodeId={nodeId}
      depth={depth}
      expandable
      icon={<Layers />}
      label={schema}
      onSelect={() =>
        select(nodeId, { kind: 'database', connectionId: conn.id, path: { database, schema } })
      }
      menu={
        <>
          <ContextMenuItem
            onSelect={() => openQueryTab({ connectionId: conn.id, database, schema })}
          >
            <SquarePen /> {t('navigator.newQuery')}
          </ContextMenuItem>
          {canDesign && (
            <ContextMenuItem
              onSelect={() => openNewDesigner(conn.id, 'table', { database, schema })}
            >
              <Plus /> {t('navigator.newObject', { type: t('designer.kinds.table') })}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => void copyText(schema, t('navigator.nameCopied'))}>
            <Copy /> {t('navigator.copyName')}
          </ContextMenuItem>
          <DataMenuItems
            connectionId={conn.id}
            database={database}
            schema={schema}
            canWrite={canDesign}
          />
        </>
      }
    >
      <Folders
        conn={conn}
        caps={caps}
        parentId={nodeId}
        path={{ database, schema }}
        depth={depth + 1}
      />
    </TreeRow>
  );
}

function Folders({
  conn,
  caps,
  parentId,
  path,
  depth,
}: {
  conn: PublicConnection;
  caps: DriverCapabilities;
  parentId: string;
  path: ObjectPath;
  depth: number;
}) {
  return (
    <>
      {caps.objectTypes.map((type) => (
        <FolderNode
          key={type}
          conn={conn}
          parentId={parentId}
          path={path}
          type={type}
          depth={depth}
        />
      ))}
    </>
  );
}

/* ---------------- folders & objects ---------------- */

function FolderNode({
  conn,
  parentId,
  path,
  type,
  depth,
}: {
  conn: PublicConnection;
  parentId: string;
  path: ObjectPath;
  type: ObjectType;
  depth: number;
}) {
  const { t } = useTranslation();
  const nodeId = `${parentId}/f:${type}`;
  const expanded = useNavigator((s) => Boolean(s.expanded[nodeId]));
  const filter = useNavigator((s) => s.filter);
  const select = useNavigator((s) => s.select);
  const objects = useObjects(conn.id, path, type, expanded);
  const visible = objects.data?.filter((o) => matches(filter, o.name));
  const open = () => openObjectList(conn.id, conn.name, path, type);
  const canWrite = useCanDesign(conn);
  const canDesign = canWrite && Boolean(designerKindFor(type));
  const [creating, setCreating] = useState(false);

  return (
    <>
      <TreeRow
        nodeId={nodeId}
        depth={depth}
        expandable
        loading={objects.isFetching && !objects.data}
        icon={expanded ? <FolderOpen /> : <Folder />}
        label={objectTypeLabel(type)}
        suffix={
          objects.data && (
            <span className="text-[11px] text-muted-foreground">{objects.data.length}</span>
          )
        }
        onSelect={() => select(nodeId, { kind: 'folder', connectionId: conn.id, path, type })}
        onActivate={open}
        menu={
          <>
            <ContextMenuItem onSelect={open}>
              <List /> {t('navigator.openList')}
            </ContextMenuItem>
            {canDesign && (
              <ContextMenuItem onSelect={() => openNewDesigner(conn.id, type, path)}>
                <Plus /> {t('navigator.newObject', { type: t(`designer.kinds.${type}`) })}
              </ContextMenuItem>
            )}
            {type === 'collection' && canWrite && (
              <ContextMenuItem onSelect={() => setCreating(true)}>
                <Plus /> {t('mongo.newCollection')}
              </ContextMenuItem>
            )}
            <ContextMenuItem onSelect={() => void objects.refetch()}>
              <RefreshCw /> {t('common.refresh')}
            </ContextMenuItem>
          </>
        }
      >
        {objects.error ? (
          <ErrorLine
            depth={depth + 1}
            error={objects.error}
            connectionId={conn.id}
            onRetry={() => void objects.refetch()}
          />
        ) : visible && visible.length === 0 ? (
          <TreeMessage depth={depth + 1}>{t('navigator.noObjects')}</TreeMessage>
        ) : (
          visible?.map((o) => (
            <ObjectNode
              key={`${o.parent ?? ''}.${o.name}(${o.signature ?? ''})`}
              conn={conn}
              parentId={nodeId}
              object={o}
              depth={depth + 1}
            />
          ))
        )}
      </TreeRow>
      {creating && (
        <NewCollection
          connectionId={conn.id}
          database={path.database!}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}

function objectNodeId(parentId: string, o: ObjectSummary): string {
  return `${parentId}/o:${o.parent ? `${o.parent}.` : ''}${o.name}${o.signature != null ? `(${o.signature})` : ''}`;
}

function ObjectNode({
  conn,
  parentId,
  object,
  depth,
}: {
  conn: PublicConnection;
  parentId: string;
  object: ObjectSummary;
  depth: number;
}) {
  const { t } = useTranslation();
  const nodeId = objectNodeId(parentId, object);
  const select = useNavigator((s) => s.select);
  const Icon = OBJECT_ICONS[object.type];
  const label = object.signature != null ? `${object.name}(${object.signature})` : object.name;
  const hasData = DATA_OBJECT_TYPES.includes(object.type);
  const isCollection = object.type === 'collection';
  const designable = Boolean(designerKindFor(object.type));
  const cmd = useObjectCommands(conn, object);
  const change = useChange(conn.id, 'mongo');
  const qc = useQueryClient();
  const dropCollection = () =>
    change.tryStart(
      t('mongo.dropCollection', { name: object.name }),
      {
        change: {
          kind: 'dropCollection',
          database: object.database!,
          collection: object.name,
        },
      },
      () => {
        useWorkspace.getState().closeTab(collectionTabId(conn.id, object.database!, object.name));
        void qc.invalidateQueries({ queryKey: ['meta', conn.id] });
      },
    );
  return (
    <>
      <TreeRow
        nodeId={nodeId}
        depth={depth}
        icon={<Icon />}
        label={label}
        title={[label, object.parent && `${t('info.table')}: ${object.parent}`, object.comment]
          .filter(Boolean)
          .join('\n')}
        suffix={
          object.parent && (
            <span className="truncate text-[11px] text-muted-foreground">{object.parent}</span>
          )
        }
        onSelect={() => select(nodeId, { kind: 'object', connectionId: conn.id, object })}
        drag={
          object.type === 'table' || object.type === 'view'
            ? {
                draggable: true,
                onDragStart: (e) => {
                  e.dataTransfer.setData(
                    OBJECT_DRAG_TYPE,
                    JSON.stringify({ connectionId: conn.id, object }),
                  );
                  e.dataTransfer.effectAllowed = 'copy';
                },
              }
            : undefined
        }
        onActivate={() => {
          select(nodeId, { kind: 'object', connectionId: conn.id, object });
          if (hasData) openTableData(conn.id, object);
          else if (isCollection) openCollection(conn.id, object.database!, object.name);
          else if (designable) openDesigner(conn.id, object);
        }}
        menu={
          <>
            {hasData && (
              <>
                <ContextMenuItem onSelect={() => openTableData(conn.id, object)}>
                  <Sheet /> {t('navigator.openData')}
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            )}
            {isCollection && <CollectionMenuItems connectionId={conn.id} object={object} />}
            <ContextMenuItem onSelect={() => void copyText(object.name, t('navigator.nameCopied'))}>
              <Copy /> {t('navigator.copyName')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void copyDDL(conn.id, object)}>
              <FileCode2 /> {t('navigator.copyDDL')}
            </ContextMenuItem>
            {hasData && (
              <DataMenuItems
                connectionId={conn.id}
                database={object.database}
                schema={object.schema}
                table={object.name}
                isTable={object.type === 'table'}
                canWrite={cmd.canWrite}
              />
            )}
            {designable && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => openDesigner(conn.id, object)}>
                  <PencilRuler /> {cmd.canWrite ? t('navigator.design') : t('navigator.viewDesign')}
                </ContextMenuItem>
                {cmd.canWrite && (
                  <ContextMenuItem
                    onSelect={() =>
                      openNewDesigner(conn.id, object.type, {
                        database: object.database,
                        schema: object.schema,
                        parent:
                          object.type === 'trigger' || object.type === 'index'
                            ? object.parent
                            : undefined,
                      })
                    }
                  >
                    <Plus />{' '}
                    {t('navigator.newObject', { type: t(`designer.kinds.${object.type}`) })}
                  </ContextMenuItem>
                )}
              </>
            )}
            {cmd.canWrite && isCollection && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem destructive onSelect={dropCollection}>
                  <Trash2 /> {t('mongo.dropCollection', { name: object.name })}
                </ContextMenuItem>
              </>
            )}
            {cmd.canWrite && !isCollection && (
              <>
                <ContextMenuSeparator />
                {RENAMABLE.includes(object.type) && (
                  <ContextMenuItem onSelect={cmd.rename}>
                    <TextCursorInput /> {t('navigator.rename')}
                  </ContextMenuItem>
                )}
                {object.type === 'table' && (
                  <ContextMenuItem destructive onSelect={cmd.truncate}>
                    <Eraser /> {t('navigator.truncate')}
                  </ContextMenuItem>
                )}
                <ContextMenuItem destructive onSelect={cmd.drop}>
                  <Trash2 /> {t('navigator.drop', { type: t(`designer.kinds.${object.type}`) })}
                </ContextMenuItem>
              </>
            )}
          </>
        }
      />
      {cmd.dialogs}
      {change.dialog}
    </>
  );
}
