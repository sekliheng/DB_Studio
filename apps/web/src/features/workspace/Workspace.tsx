import { useWorkspace, type TabKind, type WorkspaceTab } from '@/stores/workspace';
import { UsersTab } from '@/features/admin/UsersTab';
import { SettingsTab } from '@/features/admin/SettingsTab';
import { ObjectListTab, type ObjectListState } from '@/features/objects/ObjectListTab';
import { TabBar } from './TabBar';
import { WelcomeTab } from './WelcomeTab';

const VIEWS: Record<TabKind, (props: { tab: WorkspaceTab }) => React.JSX.Element> = {
  welcome: WelcomeTab,
  'admin-users': UsersTab,
  'admin-settings': SettingsTab,
  objects: ({ tab }) => <ObjectListTab state={tab.state as unknown as ObjectListState} />,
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
        {View && active && <View key={active.id} tab={active} />}
      </div>
    </section>
  );
}
