import { openModelsTab } from '@/features/models/actions';
import { openChartsTab } from '@/features/charts/actions';
import { openAutomationsTab } from '@/features/automation/actions';
import { openMonitor } from '@/features/monitor/actions';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Braces,
  CalendarClock,
  Eye,
  FileCode2,
  HardDriveDownload,
  Network,
  Plug,
  Shapes,
  SquarePen,
  Table2,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { hasRole } from '@dbstudio/shared';
import { Tooltip } from '@/components/ui/tooltip';
import { useAppName, useMe } from '@/features/auth/hooks';
import { useNavigator } from '@/stores/navigator';
import { openRedis } from '@/features/redis/actions';
import { openQueryTab } from '@/features/query/actions';
import { selectionTarget } from '@/features/navigator/selection';
import { openObjectList } from '@/features/navigator/actions';
import { useCapabilities, useConnections } from '@/features/connections/api';
import { toast } from '@/lib/toast';
import { openBackupsTab, openJobsTab, openWizard } from '@/features/jobs/actions';
import i18n from '@/i18n';
import type { ObjectType } from '@dbstudio/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { UserMenu } from './UserMenu';

interface ToolbarItem {
  key: string;
  icon: LucideIcon;
  /** Phase that delivers this tool; shown in the tooltip until then. */
  phase: number;
  /** Object types offered in a dropdown instead of one action. */
  menu?: ObjectType[];
  /** Other actions offered in a dropdown (keys of the action map). */
  tools?: string[];
}

/** Tools that already work. Each returns its click handler, or null when the user may not use it. */
function useActions(): Record<string, (() => void) | null> {
  const setDialog = useNavigator((s) => s.setDialog);
  const { data: me } = useMe();
  const canWrite = me ? hasRole(me.role, 'developer') : false;
  const conns = useConnections();
  const newQuery = () => {
    const target = selectionTarget(useNavigator.getState().selection);
    const conn = conns.data?.connections.find((c) => c.id === target.connectionId);
    // Redis has a command console instead of a SQL editor; MongoDB queries live in collections.
    if (conn?.engine === 'redis')
      openRedis(conn.id, conn.name, target.database ?? conn.database ?? 'db0', 'console');
    else if (conn?.engine === 'mongodb') toast.error(i18n.t('toolbar.openCollection'));
    else openQueryTab(target);
  };
  /** Object list of `type` for the database / schema selected in the navigator. */
  const list = (type: ObjectType) => () => {
    const target = selectionTarget(useNavigator.getState().selection);
    const conn = conns.data?.connections.find((c) => c.id === target.connectionId);
    const serverLevel = type === 'user' || type === 'role';
    if (!conn || (!serverLevel && !target.database && !target.schema)) {
      toast.error(i18n.t(serverLevel ? 'toolbar.selectConnection' : 'toolbar.selectDatabase'));
      return;
    }
    openObjectList(
      conn.id,
      conn.name,
      serverLevel ? {} : { database: target.database, schema: target.schema },
      type,
    );
  };
  return {
    connection: canWrite ? () => setDialog({ kind: 'connection' }) : null,
    table: list('table'),
    view: list('view'),
    function: list('function'),
    user: list('user'),
    ...Object.fromEntries(
      (
        ['procedure', 'trigger', 'event', 'sequence', 'materializedView', 'index'] as ObjectType[]
      ).map((type) => [`list:${type}`, list(type)]),
    ),
    newQuery,
    automation: openAutomationsTab,
    charts: openChartsTab,
    'tool:import': canWrite
      ? () => openWizard({ kind: 'import', ...selectionTarget(useNavigator.getState().selection) })
      : null,
    'tool:export': () =>
      openWizard({ kind: 'export', ...selectionTarget(useNavigator.getState().selection) }),
    'tool:transfer': canWrite
      ? () =>
          openWizard({ kind: 'transfer', ...selectionTarget(useNavigator.getState().selection) })
      : null,
    'tool:structureSync': canWrite
      ? () =>
          openWizard({
            kind: 'structureSync',
            ...selectionTarget(useNavigator.getState().selection),
          })
      : null,
    'tool:dataSync': () =>
      openWizard({ kind: 'dataSync', ...selectionTarget(useNavigator.getState().selection) }),
    'tool:jobs': openJobsTab,
    'tool:newBackup': () =>
      openWizard({ kind: 'backup', ...selectionTarget(useNavigator.getState().selection) }),
    'tool:backups': openBackupsTab,
    'tool:models': openModelsTab,
    'tool:reverseModel': () =>
      openWizard({ kind: 'reverseModel', ...selectionTarget(useNavigator.getState().selection) }),
    'tool:modelSync': canWrite
      ? () =>
          openWizard({ kind: 'modelSync', ...selectionTarget(useNavigator.getState().selection) })
      : null,
    'tool:generator': canWrite
      ? () =>
          openWizard({ kind: 'generate', ...selectionTarget(useNavigator.getState().selection) })
      : null,
    'tool:monitor': () => {
      const target = selectionTarget(useNavigator.getState().selection);
      const conn = conns.data?.connections.find((c) => c.id === target.connectionId);
      if (!conn) {
        toast.error(i18n.t('toolbar.selectConnection'));
        return;
      }
      openMonitor(conn.id, conn.name);
    },
    query: () =>
      openQueryTab({ ...selectionTarget(useNavigator.getState().selection), side: 'saved' }),
  };
}

const ITEMS: ToolbarItem[] = [
  { key: 'connection', icon: Plug, phase: 1 },
  { key: 'newQuery', icon: SquarePen, phase: 2 },
  { key: 'table', icon: Table2, phase: 3 },
  { key: 'view', icon: Eye, phase: 4 },
  { key: 'function', icon: Braces, phase: 4 },
  { key: 'user', icon: UserRound, phase: 4 },
  {
    key: 'other',
    icon: Shapes,
    phase: 4,
    menu: ['procedure', 'trigger', 'event', 'sequence', 'materializedView', 'index'],
  },
  { key: 'query', icon: FileCode2, phase: 2 },
  {
    key: 'data',
    icon: ArrowLeftRight,
    phase: 6,
    tools: ['import', 'export', 'transfer', 'structureSync', 'dataSync', 'jobs'],
  },
  { key: 'backup', icon: HardDriveDownload, phase: 7, tools: ['newBackup', 'backups'] },
  { key: 'automation', icon: CalendarClock, phase: 9 },
  { key: 'model', icon: Network, phase: 8, tools: ['models', 'reverseModel', 'modelSync'] },
  { key: 'charts', icon: BarChart3, phase: 9 },
  { key: 'utilities', icon: Activity, phase: 9, tools: ['monitor', 'generator'] },
];

export function Toolbar() {
  const { t } = useTranslation();
  const appName = useAppName();
  useEffect(() => {
    document.title = appName;
  }, [appName]);
  const actions = useActions();
  // "Other" offers only the object types the selected connection's engine has.
  const selection = useNavigator((s) => s.selection);
  const conns = useConnections();
  const selConn = conns.data?.connections.find(
    (c) => c.id === selectionTarget(selection).connectionId,
  );
  const caps = useCapabilities(selConn?.engine);
  return (
    <header
      className="flex h-14 shrink-0 items-center gap-1 border-b bg-panel px-2"
      role="toolbar"
      aria-label="Main toolbar"
    >
      <div className="mr-2 flex items-center gap-2 pl-1 pr-3">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <svg
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            aria-hidden
          >
            <ellipse cx="12" cy="6" rx="7" ry="3" />
            <path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" />
          </svg>
        </div>
        <span className="text-sm font-semibold">{appName}</span>
      </div>
      <nav className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {ITEMS.map(({ key, icon: Icon, phase, menu, tools }) => {
          if (tools)
            return (
              <DropdownMenu key={key}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[11px] text-foreground hover:bg-accent"
                  >
                    <Icon className="size-5" strokeWidth={1.6} />
                    {t(`toolbar.${key}`)}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {tools.map((tool) => {
                    const run = actions[`tool:${tool}`];
                    return (
                      <DropdownMenuItem key={tool} disabled={!run} onSelect={() => run?.()}>
                        {t(`toolbar.tools.${tool}`)}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          if (menu)
            return (
              <DropdownMenu key={key}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[11px] text-foreground hover:bg-accent"
                  >
                    <Icon className="size-5" strokeWidth={1.6} />
                    {t(`toolbar.${key}`)}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {menu
                    .filter((type) => !caps || caps.objectTypes.includes(type))
                    .map((type) => (
                      <DropdownMenuItem key={type} onSelect={() => actions[`list:${type}`]?.()}>
                        {t(`objectTypes.${type}`)}
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          const action = actions[key];
          if (action)
            return (
              <button
                key={key}
                type="button"
                onClick={action}
                className="flex h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[11px] text-foreground hover:bg-accent"
              >
                <Icon className="size-5" strokeWidth={1.6} />
                {t(`toolbar.${key}`)}
              </button>
            );
          return (
            <Tooltip key={key} content={t('toolbar.comingIn', { phase })}>
              {/* span wrapper so the tooltip still works on a disabled button */}
              <span tabIndex={0} className="rounded-md">
                <button
                  type="button"
                  disabled
                  className="flex h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-md px-2 text-[11px] text-muted-foreground disabled:opacity-60"
                >
                  <Icon className="size-5" strokeWidth={1.6} />
                  {t(`toolbar.${key}`)}
                </button>
              </span>
            </Tooltip>
          );
        })}
      </nav>
      <UserMenu />
    </header>
  );
}
