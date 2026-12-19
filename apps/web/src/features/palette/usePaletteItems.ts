import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hasRole, type ObjectSummary, type SavedQuery } from '@dbstudio/shared';
import { useToolbarActions } from '@/components/layout/useToolbarActions';
import { useAuthConfig, useMe } from '@/features/auth/hooks';
import { useConnections, useDrivers } from '@/features/connections/api';
import { openAuditTab, openProjectsTab } from '@/features/sharing/actions';
import { DATA_OBJECT_TYPES, openTableData } from '@/features/navigator/actions';
import { openQueryTab } from '@/features/query/actions';
import { savedKeys } from '@/features/query/useSaveQuery';
import { api } from '@/lib/api';
import { useCommandRegistry, useShortcutText, type CommandId } from '@/lib/shortcuts';
import { useWorkspace } from '@/stores/workspace';

export interface PaletteItem {
  id: string;
  group: 'command' | 'tab' | 'connection' | 'object' | 'saved';
  label: string;
  detail?: string;
  keys?: string;
  run(): void;
}

const TOOLS = ['import', 'export', 'transfer', 'structureSync', 'dataSync', 'jobs', 'newBackup'];
const MORE_TOOLS = ['backups', 'models', 'reverseModel', 'modelSync', 'monitor', 'generator'];

/** Everything the command palette can find: commands, tabs, connections, loaded tables, queries. */
export function usePaletteItems(): PaletteItem[] {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const actions = useToolbarActions();
  const registry = useCommandRegistry((s) => s.list);
  const keys = useShortcutText();
  const tabs = useWorkspace((s) => s.tabs);
  const { data: me } = useMe();
  const desktop = useAuthConfig().data?.desktop ?? false;
  const connections = useConnections().data?.connections;
  const drivers = useDrivers().data?.drivers;
  const saved = useQuery({
    queryKey: [...savedKeys.all, ''],
    queryFn: async () => (await api<{ queries: SavedQuery[] }>('GET', '/saved-queries')).queries,
  }).data;

  // Tables the navigator has loaded already; the palette itself never queries a database.
  const objects = useMemo(() => {
    const names = new Map(connections?.map((c) => [c.id, c.name]));
    return qc
      .getQueriesData<ObjectSummary[]>({ queryKey: ['meta'] })
      .filter(([key]) => key[2] === 'objects')
      .flatMap(([key, list]) => {
        const connectionId = key[1] as string;
        const name = names.get(connectionId);
        if (!name) return [];
        return (list ?? [])
          .filter((o) => DATA_OBJECT_TYPES.includes(o.type))
          .map((o): PaletteItem => {
            const where = [name, o.database, o.schema].filter(Boolean).join(' › ');
            return {
              id: `object:${connectionId}:${o.type}:${where}:${o.name}`,
              group: 'object',
              label: o.name,
              detail: where,
              run: () => openTableData(connectionId, o),
            };
          });
      });
  }, [qc, connections]);

  const command = (id: string, label: string, run: () => void, key?: CommandId): PaletteItem => ({
    id: `command:${id}`,
    group: 'command',
    label,
    keys: key && keys(key),
    run,
  });
  const ws = useWorkspace.getState();
  const admin = me && hasRole(me.role, 'admin');

  const registered = [...new Set(registry.flatMap((r) => r.ids))].filter((id) => id !== 'palette');
  const commands: PaletteItem[] = [
    ...registered.map((id) =>
      command(
        id,
        t(`shortcuts.commands.${id}`),
        () => registry.findLast((r) => r.ids.includes(id))?.run(id),
        id,
      ),
    ),
    ...(actions.connection
      ? [command('connection', t('navigator.newConnection'), actions.connection)]
      : []),
    ...[...TOOLS, ...MORE_TOOLS].flatMap((tool) => {
      const run = actions[`tool:${tool}`];
      return run ? [command(tool, t(`toolbar.tools.${tool}`), run)] : [];
    }),
    command('automation', t('toolbar.automation'), actions.automation!),
    command('charts', t('toolbar.charts'), actions.charts!),
    command('audit', t('audit.title'), openAuditTab),
    ...(desktop ? [] : [command('projects', t('projects.title'), openProjectsTab)]),
    ...(admin
      ? [
          command('settings', t('user.settings'), () =>
            ws.openTab(
              { kind: 'admin-settings', title: 'workspace.settings', translate: true },
              { singleton: true },
            ),
          ),
        ]
      : []),
    ...(admin && !desktop
      ? [
          command('users', t('user.manageUsers'), () =>
            ws.openTab(
              { kind: 'admin-users', title: 'workspace.users', translate: true },
              { singleton: true },
            ),
          ),
        ]
      : []),
  ];

  const sqlEngines = new Set(
    drivers?.filter((d) => d.capabilities.kind === 'sql').map((d) => d.engine),
  );
  return [
    ...commands,
    ...tabs.map((tab): PaletteItem => ({
      id: `tab:${tab.id}`,
      group: 'tab',
      label: tab.translate ? t(tab.title) : tab.title,
      run: () => ws.activate(tab.id),
    })),
    ...(connections ?? [])
      .filter((c) => sqlEngines.has(c.engine))
      .map((c): PaletteItem => ({
        id: `connection:${c.id}`,
        group: 'connection',
        label: c.name,
        detail: t('palette.queryOn'),
        run: () => openQueryTab({ connectionId: c.id, database: c.database ?? undefined }),
      })),
    ...objects,
    ...(saved ?? []).map((q): PaletteItem => ({
      id: `saved:${q.id}`,
      group: 'saved',
      label: q.name,
      detail: q.folder,
      run: () =>
        openQueryTab({
          title: q.name,
          savedQueryId: q.id,
          sql: q.sql,
          connectionId: q.connectionId ?? undefined,
          database: q.database ?? undefined,
          schema: q.schema ?? undefined,
        }),
    })),
  ];
}
