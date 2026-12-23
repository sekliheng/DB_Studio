import { useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plug,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { ConnectionGroup, PublicConnection } from '@dbstudio/shared';
import { hasRole } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ContextMenuItem } from '@/components/ui/context-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { PromptDialog, ConfirmDialog } from '@/components/ConfirmDialog';
import { useMe } from '@/features/auth/hooks';
import { useConnections, useGroupMutations, useReorder } from '@/features/connections/api';
import { useNavigator } from '@/stores/navigator';
import { ConnectionNode } from './nodes';
import { TreeMessage, TreeRow } from './TreeRow';
import { reorderConnections } from './reorder';

const DRAG_TYPE = 'application/x-dbs-connection';

export function Navigator() {
  const { t } = useTranslation();
  const me = useMe();
  const canEdit = me.data ? hasRole(me.data.role, 'developer') : false;
  const { data, isPending, error } = useConnections();
  const filter = useNavigator((s) => s.filter);
  const setFilter = useNavigator((s) => s.setFilter);
  const setDialog = useNavigator((s) => s.setDialog);
  const reorder = useReorder();
  const groupsApi = useGroupMutations();
  const [groupPrompt, setGroupPrompt] = useState<{ id?: string; name?: string } | null>(null);
  const [groupDelete, setGroupDelete] = useState<ConnectionGroup | null>(null);

  const connections = data?.connections.filter((c) => c.access === 'owner') ?? [];
  const shared = data?.connections.filter((c) => c.access !== 'owner') ?? [];
  const lower = filter.toLowerCase();
  const visible = (c: PublicConnection) =>
    !filter ||
    c.name.toLowerCase().includes(lower) ||
    Boolean(c.host?.toLowerCase().includes(lower));

  const dragFor = (c: PublicConnection) => ({
    draggable: canEdit,
    onDragStart: (e: DragEvent) => e.dataTransfer.setData(DRAG_TYPE, c.id),
    onDragOver: (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault(),
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      if (id && id !== c.id) {
        e.stopPropagation();
        reorder.mutate({
          connections: reorderConnections(connections, id, { groupId: c.groupId, beforeId: c.id }),
        });
      }
    },
  });

  const dropInto = (groupId: string | null) => ({
    onDragOver: (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault(),
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      if (id) {
        e.stopPropagation();
        reorder.mutate({ connections: reorderConnections(connections, id, { groupId }) });
      }
    },
  });

  return (
    <aside className="flex h-full flex-col bg-panel" aria-label={t('navigator.title')}>
      <div className="flex h-9 items-center justify-between border-b pl-3 pr-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('navigator.title')}
        </span>
        {canEdit && (
          <div className="flex">
            <Tooltip content={t('navigator.newConnection')}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('navigator.newConnection')}
                onClick={() => setDialog({ kind: 'connection' })}
              >
                <Plus />
              </Button>
            </Tooltip>
            <Tooltip content={t('navigator.newGroup')}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('navigator.newGroup')}
                onClick={() => setGroupPrompt({})}
              >
                <FolderPlus />
              </Button>
            </Tooltip>
            <Tooltip content={t('importExport.title')}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('importExport.title')}
                onClick={() => setDialog({ kind: 'importExport' })}
              >
                <ArrowLeftRight />
              </Button>
            </Tooltip>
          </div>
        )}
      </div>
      <div className="border-b p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            aria-label={t('navigator.filter')}
            placeholder={t('navigator.filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-7 w-full rounded-md border border-input bg-background pl-7 pr-2 text-xs placeholder:text-muted-foreground"
          />
        </div>
      </div>
      <div
        role="tree"
        aria-label={t('navigator.title')}
        className="min-h-0 flex-1 overflow-auto py-1"
        {...dropInto(null)}
      >
        {isPending && <TreeMessage depth={0}>{t('common.loading')}</TreeMessage>}
        {error && (
          <TreeMessage depth={0} tone="error">
            {error.message}
          </TreeMessage>
        )}
        {data && data.connections.length === 0 && (
          <div className="flex flex-col items-center gap-2 p-6 text-center">
            <Plug className="size-8 text-muted-foreground/50" strokeWidth={1.4} />
            <div className="text-sm font-medium">{t('navigator.empty')}</div>
            {canEdit && (
              <Button size="sm" onClick={() => setDialog({ kind: 'connection' })}>
                <Plus /> {t('navigator.newConnection')}
              </Button>
            )}
          </div>
        )}
        {data?.groups.map((g) => {
          const members = connections.filter((c) => c.groupId === g.id && visible(c));
          if (filter && members.length === 0) return null;
          return (
            <TreeRow
              key={g.id}
              nodeId={`g:${g.id}`}
              depth={0}
              expandable
              icon={<GroupIcon id={g.id} />}
              label={g.name}
              suffix={<span className="text-[11px] text-muted-foreground">{members.length}</span>}
              drag={dropInto(g.id)}
              menu={
                canEdit && (
                  <>
                    <ContextMenuItem onSelect={() => setGroupPrompt({ id: g.id, name: g.name })}>
                      <Pencil /> {t('navigator.renameGroup')}
                    </ContextMenuItem>
                    <ContextMenuItem destructive onSelect={() => setGroupDelete(g)}>
                      <Trash2 /> {t('navigator.deleteGroup')}
                    </ContextMenuItem>
                  </>
                )
              }
            >
              {members.map((c) => (
                <ConnectionNode key={c.id} conn={c} depth={1} drag={dragFor(c)} />
              ))}
            </TreeRow>
          );
        })}
        {connections
          .filter((c) => !c.groupId && visible(c))
          .map((c) => (
            <ConnectionNode key={c.id} conn={c} depth={0} drag={dragFor(c)} />
          ))}
        {shared.some(visible) && (
          <>
            <div className="px-3 pb-0.5 pt-3 text-[11px] font-semibold text-muted-foreground">
              {t('navigator.sharedWithMe')}
            </div>
            {shared.filter(visible).map((c) => (
              <ConnectionNode key={c.id} conn={c} depth={0} drag={{}} />
            ))}
          </>
        )}
      </div>

      {groupPrompt && (
        <PromptDialog
          title={groupPrompt.id ? t('navigator.renameGroup') : t('navigator.newGroup')}
          label={t('navigator.groupName')}
          initial={groupPrompt.name}
          confirmLabel={t('common.save')}
          pending={groupsApi.create.isPending || groupsApi.rename.isPending}
          error={groupsApi.create.error ?? groupsApi.rename.error}
          onClose={() => setGroupPrompt(null)}
          onSubmit={(name) => {
            const done = { onSuccess: () => setGroupPrompt(null) };
            if (groupPrompt.id) groupsApi.rename.mutate({ id: groupPrompt.id, name }, done);
            else groupsApi.create.mutate(name, done);
          }}
        />
      )}
      {groupDelete && (
        <ConfirmDialog
          title={t('navigator.deleteGroup')}
          confirmLabel={t('common.delete')}
          destructive
          onClose={() => setGroupDelete(null)}
          onConfirm={() =>
            groupsApi.remove.mutate(groupDelete.id, { onSuccess: () => setGroupDelete(null) })
          }
        >
          <p>{t('navigator.deleteGroupConfirm', { name: groupDelete.name })}</p>
        </ConfirmDialog>
      )}
    </aside>
  );
}

function GroupIcon({ id }: { id: string }) {
  const expanded = useNavigator((s) => Boolean(s.expanded[`g:${id}`]));
  return expanded ? <FolderOpen /> : <Folder />;
}
