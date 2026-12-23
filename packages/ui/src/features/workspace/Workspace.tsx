import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useWorkspace, type TabKind, type WorkspaceTab } from '@/stores/workspace';
import { watchSessionTabs } from '@/features/query/lifecycle';
import type { ObjectListState } from '@/features/objects/ObjectListTab';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { TabBar } from './TabBar';
import { WelcomeTab } from './WelcomeTab';

// Monaco and React Flow load only when a query tab opens.
const QueryTab = lazy(() => import('@/features/query/QueryTab'));
const UsersTab = lazy(() =>
  import('@/features/admin/UsersTab').then((m) => ({ default: m.UsersTab })),
);
const SettingsTab = lazy(() =>
  import('@/features/admin/SettingsTab').then((m) => ({ default: m.SettingsTab })),
);
const ObjectListTab = lazy(() =>
  import('@/features/objects/ObjectListTab').then((m) => ({ default: m.ObjectListTab })),
);
const DataTab = lazy(() => import('@/features/data/DataTab'));
const DesignerTab = lazy(() => import('@/features/designers/DesignerTab'));
const JobsTab = lazy(() => import('@/features/jobs/JobsTab').then((m) => ({ default: m.JobsTab })));
const BackupsTab = lazy(() =>
  import('@/features/sync/BackupsTab').then((m) => ({ default: m.BackupsTab })),
);

const ModelsTab = lazy(() =>
  import('@/features/models/ModelsTab').then((m) => ({ default: m.ModelsTab })),
);
const ModelTab = lazy(() => import('@/features/models/ModelTab'));
const AutomationsTab = lazy(() =>
  import('@/features/automation/AutomationsTab').then((m) => ({ default: m.AutomationsTab })),
);
const ChartsTab = lazy(() =>
  import('@/features/charts/ChartsTab').then((m) => ({ default: m.ChartsTab })),
);
const ChartTab = lazy(() => import('@/features/charts/ChartTab'));
const DashboardTab = lazy(() => import('@/features/charts/DashboardTab'));
const MonitorTab = lazy(() => import('@/features/monitor/MonitorTab'));
const MongoTab = lazy(() => import('@/features/mongo/MongoTab'));
const ProjectsTab = lazy(() =>
  import('@/features/sharing/ProjectsTab').then((m) => ({ default: m.ProjectsTab })),
);
const AuditTab = lazy(() =>
  import('@/features/audit/AuditTab').then((m) => ({ default: m.AuditTab })),
);
const RedisTab = lazy(() => import('@/features/redis/RedisTab'));

const VIEWS: Record<TabKind, (props: { tab: WorkspaceTab }) => React.JSX.Element> = {
  welcome: WelcomeTab,
  'admin-users': () => <UsersTab />,
  'admin-settings': () => <SettingsTab />,
  objects: ({ tab }) => <ObjectListTab state={tab.state as unknown as ObjectListState} />,
  query: ({ tab }) => <QueryTab tab={tab} />,
  data: ({ tab }) => <DataTab tab={tab} />,
  designer: ({ tab }) => <DesignerTab tab={tab} />,
  jobs: () => <JobsTab />,
  backups: () => <BackupsTab />,
  models: () => <ModelsTab />,
  model: ({ tab }) => <ModelTab tab={tab} />,
  monitor: ({ tab }) => <MonitorTab tab={tab} />,
  automations: () => <AutomationsTab />,
  charts: () => <ChartsTab />,
  chart: ({ tab }) => <ChartTab tab={tab} />,
  dashboard: ({ tab }) => <DashboardTab tab={tab} />,
  collection: ({ tab }) => <MongoTab tab={tab} />,
  redis: ({ tab }) => <RedisTab tab={tab} />,
  projects: () => <ProjectsTab />,
  audit: () => <AuditTab />,
};

export function Workspace() {
  const { t } = useTranslation();
  useEffect(() => watchSessionTabs(), []);
  const tabs = useWorkspace((s) => s.tabs);
  const activeId = useWorkspace((s) => s.activeId);
  const active = tabs.find((t) => t.id === activeId);
  const View = active ? VIEWS[active.kind] : null;

  return (
    <section className="flex h-full flex-col bg-background">
      <TabBar />
      <div
        role="tabpanel"
        id="workspace-panel"
        aria-labelledby={active && `tab-${active.id}`}
        className="min-h-0 flex-1 overflow-auto"
      >
        <Suspense
          fallback={<p className="p-4 text-sm text-muted-foreground">{t('common.loading')}</p>}
        >
          {View && active && (
            <ErrorBoundary key={active.id}>
              <View tab={active} />
            </ErrorBoundary>
          )}
        </Suspense>
      </div>
    </section>
  );
}
