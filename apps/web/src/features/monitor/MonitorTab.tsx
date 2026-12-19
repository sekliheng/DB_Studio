import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasRole } from '@dbstudio/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMe } from '@/features/auth/hooks';
import { useCapabilities, useConnections } from '@/features/connections/api';
import type { WorkspaceTab } from '@/stores/workspace';
import { ProcessesPanel } from './ProcessesPanel';
import { StatusPanel } from './StatusPanel';
import { VariablesPanel } from './VariablesPanel';

/** Server monitor for one connection: processes, variables and live status. */
export default function MonitorTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const connectionId = (tab.state as { connectionId: string }).connectionId;
  const conn = useConnections().data?.connections.find((c) => c.id === connectionId);
  const caps = useCapabilities(conn?.engine);
  const { data: me } = useMe();
  const canWrite = !!me && hasRole(me.role, 'developer') && !conn?.readOnly;
  const panels = caps
    ? [
        caps.processList && 'processes',
        caps.serverStatus && 'status',
        caps.serverVariables && 'variables',
      ].filter((p): p is string => !!p)
    : [];
  const [view, setView] = useState<string>();
  if (!conn || !caps)
    return <p className="p-4 text-sm text-muted-foreground">{t('common.loading')}</p>;
  if (!panels.length)
    return <p className="p-4 text-sm text-muted-foreground">{t('monitor.unsupported')}</p>;
  const active = view && panels.includes(view) ? view : panels[0]!;
  const production = conn.isProduction;
  return (
    <Tabs value={active} onValueChange={setView} className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b px-3 pt-1.5">
        <h2 className="text-sm font-semibold">{t('monitor.title', { name: conn.name })}</h2>
        <TabsList>
          {panels.map((p) => (
            <TabsTrigger key={p} value={p}>
              {t(`monitor.${p}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsContent value="processes" className="min-h-0 flex-1">
        <ProcessesPanel
          connectionId={connectionId}
          canKill={caps.killProcess}
          canCancel={caps.killQuery}
          canWrite={canWrite}
          production={production}
        />
      </TabsContent>
      <TabsContent value="status" className="min-h-0 flex-1">
        <StatusPanel connectionId={connectionId} />
      </TabsContent>
      <TabsContent value="variables" className="min-h-0 flex-1">
        <VariablesPanel
          connectionId={connectionId}
          canEdit={canWrite && caps.editVariables}
          production={production}
        />
      </TabsContent>
    </Tabs>
  );
}
