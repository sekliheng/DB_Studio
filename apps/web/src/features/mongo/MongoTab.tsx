import { useTranslation } from 'react-i18next';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import type { MongoTabState, MongoView } from './actions';
import { DocumentsPanel } from './DocumentsPanel';
import { IndexesPanel } from './IndexesPanel';
import { PipelinePanel } from './PipelinePanel';
import { SchemaPanel } from './SchemaPanel';

/** One MongoDB collection: documents, aggregation, indexes and schema analysis. */
export default function MongoTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const state = tab.state as MongoTabState;
  const updateTab = useWorkspace((s) => s.updateTab);
  return (
    <Tabs
      value={state.view ?? 'documents'}
      onValueChange={(v) => updateTab(tab.id, { state: { view: v as MongoView } })}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex items-center gap-3 border-b px-3 pt-1.5">
        <h2 className="truncate text-sm font-semibold">
          {state.database}.{state.collection}
        </h2>
        <TabsList className="border-b-0">
          {(['documents', 'aggregate', 'indexes', 'schema'] as const).map((v) => (
            <TabsTrigger key={v} value={v}>
              {t(`mongo.${v}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsContent value="documents">
        <DocumentsPanel tabId={tab.id} state={state} />
      </TabsContent>
      <TabsContent value="aggregate">
        <PipelinePanel tabId={tab.id} state={state} />
      </TabsContent>
      <TabsContent value="indexes">
        <IndexesPanel state={state} />
      </TabsContent>
      <TabsContent value="schema">
        <SchemaPanel state={state} />
      </TabsContent>
    </Tabs>
  );
}
