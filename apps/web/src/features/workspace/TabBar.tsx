import { useTranslation } from 'react-i18next';
import { FileCode2, FolderOpen, Home, Settings, Users, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspace, type TabKind } from '@/stores/workspace';

const ICONS: Record<TabKind, typeof Home> = {
  welcome: Home,
  'admin-users': Users,
  'admin-settings': Settings,
  objects: FolderOpen,
  query: FileCode2,
};

export function TabBar() {
  const { t } = useTranslation();
  const tabs = useWorkspace((s) => s.tabs);
  const activeId = useWorkspace((s) => s.activeId);
  const activate = useWorkspace((s) => s.activate);
  const closeTab = useWorkspace((s) => s.closeTab);

  return (
    <div role="tablist" className="flex h-9 shrink-0 items-end overflow-x-auto border-b bg-panel">
      {tabs.map((tab) => {
        const Icon = ICONS[tab.kind];
        const active = tab.id === activeId;
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => activate(tab.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
            onKeyDown={(e) => e.key === 'Enter' && activate(tab.id)}
            className={cn(
              'group flex h-full max-w-56 cursor-default items-center gap-1.5 border-r px-3 text-xs',
              active
                ? 'bg-background text-foreground shadow-[inset_0_2px_0_var(--primary)]'
                : 'text-muted-foreground hover:bg-muted',
            )}
          >
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate" title={tab.translate ? undefined : tab.title}>
              {tab.translate ? t(tab.title) : tab.title}
            </span>
            <button
              type="button"
              aria-label={t('workspace.closeTab')}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(tab.id);
              }}
              className="ml-1 rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100 aria-selected:opacity-100 focus-visible:opacity-100"
            >
              <X className="size-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
