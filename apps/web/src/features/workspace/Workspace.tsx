import { useWorkspace, type TabKind } from '@/stores/workspace';
import { UsersTab } from '@/features/admin/UsersTab';
import { TabBar } from './TabBar';
import { WelcomeTab } from './WelcomeTab';

const VIEWS: Record<TabKind, () => React.JSX.Element> = {
  welcome: WelcomeTab,
  'admin-users': UsersTab,
};

export function Workspace() {
  const tabs = useWorkspace((s) => s.tabs);
  const activeId = useWorkspace((s) => s.activeId);
  const active = tabs.find((t) => t.id === activeId);
  const View = active ? VIEWS[active.kind] : null;

  return (
    <section className="flex h-full flex-col bg-background">
      <TabBar />
      <div role="tabpanel" className="min-h-0 flex-1 overflow-auto">
        {View && <View />}
      </div>
    </section>
  );
}
