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
import { useAppName } from '@/features/auth/hooks';
import { useNavigator } from '@/stores/navigator';
import { selectionTarget } from '@/features/navigator/selection';
import { useCapabilities, useConnections } from '@/features/connections/api';
import type { ObjectType } from '@dbstudio/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { UserMenu } from './UserMenu';
import { useToolbarActions } from './useToolbarActions';

interface ToolbarItem {
  key: string;
  icon: LucideIcon;
  /** Object types offered in a dropdown instead of one action. */
  menu?: ObjectType[];
  /** Other actions offered in a dropdown (keys of the action map). */
  tools?: string[];
}

const ITEMS: ToolbarItem[] = [
  { key: 'connection', icon: Plug },
  { key: 'newQuery', icon: SquarePen },
  { key: 'table', icon: Table2 },
  { key: 'view', icon: Eye },
  { key: 'function', icon: Braces },
  { key: 'user', icon: UserRound },
  {
    key: 'other',
    icon: Shapes,

    menu: ['procedure', 'trigger', 'event', 'sequence', 'materializedView', 'index'],
  },
  { key: 'query', icon: FileCode2 },
  {
    key: 'data',
    icon: ArrowLeftRight,

    tools: ['import', 'export', 'transfer', 'structureSync', 'dataSync', 'jobs'],
  },
  { key: 'backup', icon: HardDriveDownload, tools: ['newBackup', 'backups'] },
  { key: 'automation', icon: CalendarClock },
  { key: 'model', icon: Network, tools: ['models', 'reverseModel', 'modelSync'] },
  { key: 'charts', icon: BarChart3 },
  { key: 'utilities', icon: Activity, tools: ['monitor', 'generator'] },
];

export function Toolbar() {
  const { t } = useTranslation();
  const appName = useAppName();
  useEffect(() => {
    document.title = appName;
  }, [appName]);
  const actions = useToolbarActions();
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
      aria-label={t('toolbar.label')}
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
        {ITEMS.map(({ key, icon: Icon, menu, tools }) => {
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
          // Not available to this user.
          if (!action) return null;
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
        })}
      </nav>
      <UserMenu />
    </header>
  );
}
