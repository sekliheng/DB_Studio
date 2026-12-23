import { hasRole, type ObjectType } from '@dbstudio/shared';
import { openModelsTab } from '@/features/models/actions';
import { openChartsTab } from '@/features/charts/actions';
import { openAutomationsTab } from '@/features/automation/actions';
import { openMonitor } from '@/features/monitor/actions';
import { useMe } from '@/features/auth/hooks';
import { useNavigator } from '@/stores/navigator';
import { openRedis } from '@/features/redis/actions';
import { openQueryTab } from '@/features/query/actions';
import { selectionTarget } from '@/features/navigator/selection';
import { openObjectList } from '@/features/navigator/actions';
import { useConnections } from '@/features/connections/api';
import { openBackupsTab, openJobsTab, openWizard } from '@/features/jobs/actions';
import { toast } from '@/lib/toast';
import i18n from '@/i18n';

/** Click handlers of the toolbar, also used by the command palette; null when the user may not use one. */
export function useToolbarActions(): Record<string, (() => void) | null> {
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
