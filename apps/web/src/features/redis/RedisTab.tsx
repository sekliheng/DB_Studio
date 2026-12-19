import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useConnection } from '@/features/connections/api';
import { openMonitor } from '@/features/monitor/actions';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import type { RedisTabState } from './actions';
import { BrowserPanel } from './BrowserPanel';
import { ConsolePanel } from './ConsolePanel';

/** One Redis database: key browser and command console. */
export default function RedisTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const state = tab.state as RedisTabState;
  const updateTab = useWorkspace((s) => s.updateTab);
  const conn = useConnection(state.connectionId);
  return (
    <Tabs
      value={state.view ?? 'browser'}
      onValueChange={(v) => updateTab(tab.id, { state: { view: v } })}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex items-center gap-3 border-b px-3 pt-1.5">
        <h2 className="truncate text-sm font-semibold">
          {conn?.name} · {state.database}
        </h2>
        <TabsList className="border-b-0">
          <TabsTrigger value="browser">{t('redis.keys')}</TabsTrigger>
          <TabsTrigger value="console">{t('redis.console')}</TabsTrigger>
        </TabsList>
        {conn && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => openMonitor(conn.id, conn.name)}
          >
            <Activity /> {t('redis.serverInfo')}
          </Button>
        )}
      </div>
      <TabsContent value="browser">
        <BrowserPanel tabId={tab.id} state={state} />
      </TabsContent>
      {/* Stays mounted: the output would be lost when switching to the keys and back. */}
      <TabsContent value="console" forceMount className="data-[state=inactive]:hidden">
        <ConsolePanel state={state} />
      </TabsContent>
    </Tabs>
  );
}
