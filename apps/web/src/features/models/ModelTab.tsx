import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkerType, type Edge, type NodeChangeset } from '@xyflow/react';
import type { ModelDocument } from '@dbstudio/shared';
import { layoutModel } from '@dbstudio/sql-tools';
import { DiagramCanvas } from '@/components/DiagramCanvas';
import { exportDiagram, type DiagramFormat } from '@/components/diagram-export';
import { ErrorBox } from '@/components/ErrorBox';
import { useDraft } from '@/features/designers/useDraft';
import { openWizard } from '@/features/jobs/actions';
import { isCommand } from '@/lib/shortcuts';
import { toast } from '@/lib/toast';
import type { WorkspaceTab } from '@/stores/workspace';
import { useWorkspace } from '@/stores/workspace';
import { useModel, useSaveModel } from './api';
import { ForwardDialog } from './ForwardDialog';
import {
  addEntity,
  addNote,
  addRelationship,
  nextPosition,
  removeEntity,
  removeNote,
  removeRelationship,
  updateEntity,
  updateNote,
} from './model-edit';
import { ModelToolbar } from './ModelToolbar';
import { NODE_TYPES } from './node-types';
import type { ModelFlowNode } from './nodes';
import { PropertiesPanel, type Selection } from './PropertiesPanel';

interface Draft {
  name: string;
  document: ModelDocument;
}

/** Workspace tab of one saved model (ER diagram). */
export default function ModelTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const id = tab.state?.modelId as string | undefined;
  const model = useModel(id);
  if (model.error) return <ErrorBox error={model.error} />;
  if (!model.data)
    return <p className="p-4 text-sm text-muted-foreground">{t('common.loading')}</p>;
  return (
    <ModelEditor tab={tab} id={model.data.id} name={model.data.name} doc={model.data.document} />
  );
}

function ModelEditor({
  tab,
  id,
  name,
  doc: saved,
}: {
  tab: WorkspaceTab;
  id: string;
  name: string;
  doc: ModelDocument;
}) {
  const { t } = useTranslation();
  const initial = useMemo<Draft>(() => ({ name, document: saved }), [name, saved]);
  const { draft, setDraft, dirty, reset } = useDraft<Draft>(tab.id, initial);
  const [selection, setSelection] = useState<Selection>();
  const [logical, setLogical] = useState(false);
  const [forward, setForward] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const save = useSaveModel();
  const updateTab = useWorkspace((s) => s.updateTab);

  const doc = draft!.document;
  const setDoc = (d: ModelDocument) => setDraft({ ...draft!, document: d });

  const doSave = (then?: () => void) =>
    save.mutate(
      { id, name: draft!.name, document: doc },
      {
        onSuccess: (m) => {
          reset();
          updateTab(tab.id, { title: m.name, translate: false });
          then?.();
        },
      },
    );

  const hidden = new Set(doc.layers.filter((l) => !l.visible).map((l) => l.id));
  const layerColor = new Map(doc.layers.map((l) => [l.id, l.color]));
  const fkColumns = new Set(
    doc.relationships.flatMap((r) => (r.cardinality === 'N:M' ? [] : r.columns.map((p) => p.from))),
  );
  const visibleEntities = doc.entities.filter((e) => !e.layerId || !hidden.has(e.layerId));
  const nodes: ModelFlowNode[] = [
    ...visibleEntities.map((e): ModelFlowNode => ({
      id: e.id,
      type: 'entity',
      position: { x: e.x, y: e.y },
      selected: selection?.kind === 'entity' && selection.id === e.id,
      data: {
        entity: e,
        logical,
        fkColumns,
        color: e.color ?? (e.layerId ? layerColor.get(e.layerId) : undefined),
      },
    })),
    ...doc.notes
      .filter((n) => !n.layerId || !hidden.has(n.layerId))
      .map((n): ModelFlowNode => ({
        id: n.id,
        type: 'note',
        position: { x: n.x, y: n.y },
        selected: selection?.kind === 'note' && selection.id === n.id,
        data: { note: n },
      })),
  ];
  const shown = new Set(visibleEntities.map((e) => e.id));
  const edges: Edge[] = doc.relationships
    .filter((r) => shown.has(r.from) && shown.has(r.to))
    .map((r) => ({
      id: r.id,
      source: r.from,
      target: r.to,
      type: 'smoothstep',
      label: r.cardinality,
      selected: selection?.kind === 'relationship' && selection.id === r.id,
      style: r.cardinality === 'N:M' ? { strokeDasharray: '6 4' } : undefined,
      markerEnd: { type: MarkerType.ArrowClosed },
      data: { testid: 'model-relationship' },
    }));

  const onNodesChange = (changes: NodeChangeset<ModelFlowNode>) => {
    let d = doc;
    for (const c of nodes.flatMap((n) => changes.getForNode(n.id))) {
      if (c.type !== 'position' || !c.position) continue;
      const { x, y } = c.position;
      d = d.entities.some((e) => e.id === c.id)
        ? updateEntity(d, c.id, (e) => ({ ...e, x, y }))
        : updateNote(d, c.id, { x, y });
    }
    if (d !== doc) setDoc(d);
  };

  const removeSelected = () => {
    if (!selection) return;
    if (selection.kind === 'entity') setDoc(removeEntity(doc, selection.id));
    if (selection.kind === 'relationship') setDoc(removeRelationship(doc, selection.id));
    if (selection.kind === 'note') setDoc(removeNote(doc, selection.id));
    setSelection(undefined);
  };

  const onExport = (format: DiagramFormat) => {
    if (!wrapper.current) return;
    exportDiagram(wrapper.current, nodes, format, draft!.name).catch((err: unknown) =>
      toast.error(err instanceof Error ? err.message : String(err)),
    );
  };

  return (
    <div
      className="flex h-full flex-col"
      data-testid="model-designer"
      onKeyDown={(e) => {
        if (isCommand(e, 'save')) {
          e.preventDefault();
          if (dirty) doSave();
        }
      }}
    >
      <ModelToolbar
        name={draft!.name}
        dirty={dirty}
        saving={save.isPending}
        logical={logical}
        onLogical={setLogical}
        onSave={() => doSave()}
        onAddTable={() => {
          const [d, newIdValue] = addEntity(doc, nextPosition(doc));
          setDoc(d);
          setSelection({ kind: 'entity', id: newIdValue });
        }}
        onAddNote={() => {
          const [d, noteId] = addNote(doc, nextPosition(doc));
          setDoc(d);
          setSelection({ kind: 'note', id: noteId });
        }}
        onLayout={() => setDoc(layoutModel(doc))}
        onExport={onExport}
        onForward={() => setForward(true)}
        onSync={() =>
          doSave(() => openWizard({ kind: 'modelSync', modelId: id, engine: doc.engine }))
        }
      />
      <ErrorBox error={save.error} />
      <div className="flex min-h-0 flex-1">
        <div
          ref={wrapper}
          className="min-w-0 flex-1 bg-background"
          tabIndex={-1}
          onKeyDown={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('input, textarea, select')) return;
            if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
          }}
        >
          <DiagramCanvas<ModelFlowNode, Edge>
            label={t('model.canvas')}
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) =>
              setSelection({ kind: n.type === 'note' ? 'note' : 'entity', id: n.id })
            }
            onEdgeClick={(_, e) => setSelection({ kind: 'relationship', id: e.id })}
            onPaneClick={() => setSelection(undefined)}
            onConnect={(c) => {
              if (!c.source || !c.target) return;
              const [d, relId] = addRelationship(doc, c.source, c.target);
              if (!relId) {
                toast.error(t('model.parentNeedsKey'));
                return;
              }
              setDoc(d);
              setSelection({ kind: 'relationship', id: relId });
            }}
            fitView
          />
        </div>
        <PropertiesPanel
          name={draft!.name}
          onName={(n) => setDraft({ ...draft!, name: n })}
          doc={doc}
          onChange={setDoc}
          selection={selection}
          onSelect={setSelection}
          onRemove={removeSelected}
        />
      </div>
      {forward && (
        <ForwardDialog
          doc={doc}
          name={draft!.name}
          onClose={() => setForward(false)}
          onSync={() => {
            setForward(false);
            doSave(() => openWizard({ kind: 'modelSync', modelId: id, engine: doc.engine }));
          }}
        />
      )}
    </div>
  );
}
