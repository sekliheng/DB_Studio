import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LayoutGrid,
  List,
  PencilRuler,
  Plus,
  RefreshCw,
  Rows3,
  Search,
  Sheet,
  Trash2,
} from 'lucide-react';
import type { ObjectPath, ObjectSummary, ObjectType } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { cn } from '@/lib/utils';
import { formatBytes, formatCount } from '@/lib/format';
import { useNavigator } from '@/stores/navigator';
import { OBJECT_ICONS } from '@/features/navigator/icons';
import { useConnection, useObjects } from '@/features/connections/api';
import { DATA_OBJECT_TYPES, openTableData } from '@/features/navigator/actions';
import { designerKindFor, openDesigner, openNewDesigner } from '@/features/designers/actions';
import { openCollection } from '@/features/mongo/actions';
import { useObjectCommands } from '@/features/designers/ObjectCommands';
import type { PublicConnection } from '@dbstudio/shared';

type Mode = 'grid' | 'list' | 'detail';

export interface ObjectListState {
  connectionId: string;
  database?: string;
  schema?: string;
  type: ObjectType;
}

/** Main-area list of the objects in one folder, with grid / list / detail views. */
export function ObjectListTab({ state }: { state: ObjectListState }) {
  const { t } = useTranslation();
  const path: ObjectPath = { database: state.database, schema: state.schema };
  const objects = useObjects(state.connectionId, path, state.type, true);
  const [mode, setMode] = useState<Mode>('detail');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: keyof ObjectSummary; desc: boolean }>({
    key: 'name',
    desc: false,
  });
  const select = useNavigator((s) => s.select);
  const selectedId = useNavigator((s) => s.selectedNodeId);
  const Icon = OBJECT_ICONS[state.type];
  const rows = useMemo(() => {
    const list = (objects.data ?? []).filter((o) =>
      o.name.toLowerCase().includes(filter.toLowerCase()),
    );
    return [...list].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av ?? '').localeCompare(String(bv ?? ''));
      return sort.desc ? -cmp : cmp;
    });
  }, [objects.data, filter, sort]);

  const nodeId = (o: ObjectSummary) =>
    `list:${state.connectionId}:${o.schema ?? o.database}:${o.parent ?? ''}.${o.name}(${o.signature ?? ''})`;
  const pick = (o: ObjectSummary) =>
    select(nodeId(o), { kind: 'object', connectionId: state.connectionId, object: o });
  const conn = useConnection(state.connectionId);
  const selected = rows.find((o) => nodeId(o) === selectedId);
  const open = (o: ObjectSummary) => {
    if (DATA_OBJECT_TYPES.includes(o.type)) openTableData(state.connectionId, o);
    else if (o.type === 'collection') openCollection(state.connectionId, o.database!, o.name);
    else openDesigner(state.connectionId, o);
  };

  const header = (key: keyof ObjectSummary, label: string, align?: 'right') => (
    <th
      className={cn(
        'cursor-default select-none px-3 py-1.5 font-medium hover:text-foreground',
        align === 'right' && 'text-right',
      )}
      onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : false }))}
      aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
    >
      {label}
      {sort.key === key && (sort.desc ? ' ▾' : ' ▴')}
    </th>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            aria-label={t('objects.filter')}
            placeholder={t('objects.filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-7 w-full rounded-md border border-input bg-background pl-7 pr-2 text-xs"
          />
        </div>
        <span className="text-xs text-muted-foreground">
          {t('objects.count', { count: rows.length })}
        </span>
        {conn && <ListCommands conn={conn} state={state} selected={selected} onOpen={open} />}
        <div
          className="ml-auto flex items-center gap-0.5"
          role="radiogroup"
          aria-label={t('objects.viewMode')}
        >
          {(
            [
              ['grid', LayoutGrid],
              ['list', List],
              ['detail', Rows3],
            ] as const
          ).map(([m, MIcon]) => (
            <Button
              key={m}
              variant={mode === m ? 'outline' : 'ghost'}
              size="icon"
              role="radio"
              aria-checked={mode === m}
              aria-label={t(`objects.mode.${m}`)}
              onClick={() => setMode(m)}
            >
              <MIcon />
            </Button>
          ))}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('common.refresh')}
            onClick={() => void objects.refetch()}
          >
            <RefreshCw className={objects.isFetching ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {objects.error && <ErrorBox error={objects.error} className="m-3" />}
        {mode === 'detail' && (
          <table className="w-full border-collapse text-xs" data-testid="object-table">
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr className="border-b">
                {header('name', t('info.name'))}
                {header('parent', t('info.table'))}
                {header('rowCount', t('info.rows'), 'right')}
                {header('sizeBytes', t('info.size'), 'right')}
                {header('engine', t('info.engine'))}
                {header('comment', t('info.comment'))}
                {header('createdAt', t('info.created'))}
                {header('updatedAt', t('info.updated'))}
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr
                  key={nodeId(o)}
                  className={cn(
                    'border-b',
                    selectedId === nodeId(o) ? 'bg-accent' : 'hover:bg-muted',
                  )}
                  onClick={() => pick(o)}
                  onDoubleClick={() => open(o)}
                >
                  <td className="px-3 py-1">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon className="size-3.5 text-muted-foreground" />
                      {o.name}
                      {o.signature != null && (
                        <span className="text-muted-foreground">({o.signature})</span>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-1">{o.parent}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{formatCount(o.rowCount)}</td>
                  <td className="px-3 py-1 text-right tabular-nums">{formatBytes(o.sizeBytes)}</td>
                  <td className="px-3 py-1">{o.engine}</td>
                  <td className="max-w-64 truncate px-3 py-1" title={o.comment}>
                    {o.comment}
                  </td>
                  <td className="px-3 py-1 text-muted-foreground">{o.createdAt}</td>
                  <td className="px-3 py-1 text-muted-foreground">{o.updatedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {mode !== 'detail' && (
          <div
            className={cn(
              'p-3',
              mode === 'grid'
                ? 'grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2'
                : 'columns-[14rem] gap-4',
            )}
          >
            {rows.map((o) => (
              <button
                key={nodeId(o)}
                type="button"
                onClick={() => pick(o)}
                onDoubleClick={() => open(o)}
                title={o.comment ?? o.name}
                className={cn(
                  'flex w-full items-center rounded text-left text-xs',
                  mode === 'grid' ? 'flex-col gap-1.5 p-2 text-center' : 'gap-1.5 px-1.5 py-0.5',
                  selectedId === nodeId(o) ? 'bg-accent' : 'hover:bg-muted',
                )}
              >
                <Icon
                  className={cn(
                    'shrink-0 text-muted-foreground',
                    mode === 'grid' ? 'size-7' : 'size-3.5',
                  )}
                  strokeWidth={mode === 'grid' ? 1.3 : 2}
                />
                <span className="w-full truncate">{o.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ListCommands({
  conn,
  state,
  selected,
  onOpen,
}: {
  conn: PublicConnection;
  state: ObjectListState;
  selected: ObjectSummary | undefined;
  onOpen(o: ObjectSummary): void;
}) {
  const { t } = useTranslation();
  const designable = Boolean(designerKindFor(state.type));
  const cmd = useObjectCommands(conn, selected ?? { type: state.type, name: '' });
  return (
    <div className="flex items-center gap-0.5 border-l pl-2">
      {(DATA_OBJECT_TYPES.includes(state.type) || state.type === 'collection') && (
        <Button
          size="sm"
          variant="ghost"
          disabled={!selected}
          onClick={() => selected && onOpen(selected)}
        >
          <Sheet /> {t('objects.open')}
        </Button>
      )}
      {designable && (
        <Button
          size="sm"
          variant="ghost"
          disabled={!selected}
          onClick={() => selected && openDesigner(conn.id, selected)}
        >
          <PencilRuler /> {t('navigator.design')}
        </Button>
      )}
      {designable && cmd.canWrite && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            openNewDesigner(conn.id, state.type, { database: state.database, schema: state.schema })
          }
        >
          <Plus /> {t('objects.new')}
        </Button>
      )}
      {designable && cmd.canWrite && (
        <Button size="sm" variant="ghost" disabled={!selected} onClick={cmd.drop}>
          <Trash2 /> {t('objects.drop')}
        </Button>
      )}
      {cmd.dialogs}
    </div>
  );
}
