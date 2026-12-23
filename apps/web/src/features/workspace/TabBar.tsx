import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  BarChart3,
  CalendarClock,
  LayoutDashboard,
  FileCode2,
  FileJson2,
  KeyRound,
  FolderOpen,
  Home,
  ListChecks,
  Network,
  DatabaseBackup,
  PencilRuler,
  ScrollText,
  Settings,
  Sheet,
  Users,
  X,
} from 'lucide-react';
import { useCommands } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useWorkspace, type TabKind } from '@/stores/workspace';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { showProductionStripes } from '@/lib/production';
import { useConnections } from '@/features/connections/api';
import { tabHasEdits, useDataEdits } from '@/features/data/store';
import { useDesignerDirty } from '@/features/designers/state';

const ICONS: Record<TabKind, typeof Home> = {
  welcome: Home,
  'admin-users': Users,
  'admin-settings': Settings,
  objects: FolderOpen,
  query: FileCode2,
  data: Sheet,
  designer: PencilRuler,
  jobs: ListChecks,
  backups: DatabaseBackup,
  models: Network,
  model: Network,
  monitor: Activity,
  automations: CalendarClock,
  charts: BarChart3,
  chart: BarChart3,
  dashboard: LayoutDashboard,
  collection: FileJson2,
  redis: KeyRound,
  projects: Users,
  audit: ScrollText,
};

export function TabBar() {
  const { t } = useTranslation();
  const tabs = useWorkspace((s) => s.tabs);
  const activeId = useWorkspace((s) => s.activeId);
  const activate = useWorkspace((s) => s.activate);
  const forceClose = useWorkspace((s) => s.closeTab);
  const dirtyTabs = useDataEdits((s) => s.pending);
  const designerDirty = useDesignerDirty((s) => s.dirty);
  const [confirmClose, setConfirmClose] = useState<string | null>(null);
  // TreeDB marks tabs of production connections with an amber striped underline.
  const conns = useConnections();
  const prodIds = new Set(
    showProductionStripes
      ? (conns.data?.connections.filter((c) => c.isProduction).map((c) => c.id) ?? [])
      : [],
  );
  const isDirty = (id: string) =>
    tabHasEdits(dirtyTabs, id) ||
    Object.entries(designerDirty).some(([k, d]) => d && (k === id || k.startsWith(`${id}:`)));
  // Tabs with unsaved grid edits or designer changes ask before closing.
  const closeTab = (id: string) => {
    if (isDirty(id)) setConfirmClose(id);
    else forceClose(id);
  };
  const step = (by: number) => {
    const i = tabs.findIndex((x) => x.id === activeId);
    const next = tabs[(i + by + tabs.length) % tabs.length];
    if (next) activate(next.id);
  };
  const onTabKey = (e: React.KeyboardEvent<HTMLElement>, id: string) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === 'Delete') closeTab(id);
    else if (e.key === 'Enter' || e.key === ' ') activate(id);
    else if (by) {
      step(by);
      const strip = [...e.currentTarget.parentElement!.querySelectorAll<HTMLElement>('[role=tab]')];
      strip.at((strip.indexOf(e.currentTarget) + by) % strip.length)?.focus();
    } else return;
    e.preventDefault();
  };
  useCommands({
    closeTab: () => activeId && closeTab(activeId),
    nextTab: () => step(1),
    previousTab: () => step(-1),
  });

  return (
    <div
      role="tablist"
      aria-label={t('workspace.tabs')}
      className="flex h-9 shrink-0 items-end overflow-x-auto border-b bg-panel"
    >
      {tabs.map((tab) => {
        const Icon = ICONS[tab.kind];
        const active = tab.id === activeId;
        const production = prodIds.has(String(tab.state?.connectionId ?? ''));
        return (
          <div
            key={tab.id}
            role="tab"
            id={`tab-${tab.id}`}
            aria-controls={active ? 'workspace-panel' : undefined}
            aria-keyshortcuts="Delete"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => activate(tab.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
            onKeyDown={(e) => onTabKey(e, tab.id)}
            className={cn(
              'group relative flex h-full max-w-56 cursor-default items-center gap-1.5 border-r px-3 text-xs',
              active
                ? 'bg-background text-foreground shadow-[inset_0_2px_0_var(--primary)]'
                : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {production && (
              <span
                className="production-stripes absolute inset-x-0 bottom-0 h-[3px]"
                title={t('query.production')}
              />
            )}
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate" title={tab.translate ? undefined : tab.title}>
              {tab.translate ? t(tab.title) : tab.title}
            </span>
            {isDirty(tab.id) && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-amber-500"
                aria-label={t('workspace.unsaved')}
              />
            )}
            {/* For the mouse only: a tab may not contain a button. Keys: Delete, or the shortcut. */}
            <span
              aria-hidden
              data-testid="close-tab"
              title={t('workspace.closeTab')}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(tab.id);
              }}
              className="ml-1 rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100 group-aria-selected:opacity-100"
            >
              <X className="size-3" />
            </span>
          </div>
        );
      })}
      {confirmClose && (
        <ConfirmDialog
          title={t('workspace.discardTitle')}
          confirmLabel={t('workspace.discardAndClose')}
          destructive
          onConfirm={() => {
            forceClose(confirmClose);
            setConfirmClose(null);
          }}
          onClose={() => setConfirmClose(null)}
        >
          {t('workspace.discardBody')}
        </ConfirmDialog>
      )}
    </div>
  );
}
