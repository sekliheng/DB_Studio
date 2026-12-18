import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { ExplainResult, PlanNode } from '@dbstudio/shared';
import { cn } from '@/lib/utils';
import { useIsDark } from '@/lib/useIsDark';
import { layoutPlan } from './plan-layout';

type PlanNodeData = { node: PlanNode; heat: number; analyze: boolean };
type FlowNode = Node<PlanNodeData, 'plan'>;

/** Self cost/time of a node (its total minus its children's), used for the heat colour. */
function selfWeight(n: PlanNode, analyze: boolean): number {
  const v = (x: PlanNode) => (analyze ? (x.actualTimeMs ?? 0) : (x.estimatedCost ?? 0));
  return Math.max(0, v(n) - n.children.reduce((s, c) => s + v(c), 0));
}

const fmt = (n?: number) =>
  n == null
    ? ''
    : n >= 1e6
      ? `${(n / 1e6).toFixed(1)}M`
      : n >= 1e4
        ? `${(n / 1e3).toFixed(1)}k`
        : String(Math.round(n * 100) / 100);

function PlanBox({ data }: NodeProps<FlowNode>) {
  const { t } = useTranslation();
  const { node: n, heat, analyze } = data;
  return (
    <div
      className={cn(
        'w-[230px] rounded-md border bg-background px-2.5 py-1.5 text-[11px] shadow-sm',
        heat > 0.6
          ? 'border-red-500 ring-2 ring-red-500/30'
          : heat > 0.25
            ? 'border-amber-500'
            : 'border-border',
      )}
      title={Object.entries(n.details)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join('\n')}
    >
      <Handle type="target" position={Position.Top} className="!opacity-0" />
      <div className="truncate font-semibold">{n.operation}</div>
      {n.object && <div className="truncate text-muted-foreground">{n.object}</div>}
      <div className="mt-1 grid grid-cols-2 gap-x-2 tabular-nums text-muted-foreground">
        {n.estimatedCost != null && (
          <span>
            {t('plan.cost')}: {fmt(n.estimatedCost)}
          </span>
        )}
        {n.estimatedRows != null && (
          <span>
            {t('plan.rows')}: {fmt(n.estimatedRows)}
          </span>
        )}
        {analyze && n.actualTimeMs != null && (
          <span>
            {t('plan.time')}: {fmt(n.actualTimeMs)} ms
          </span>
        )}
        {analyze && n.actualRows != null && (
          <span>
            {t('plan.actual')}: {fmt(n.actualRows)}
          </span>
        )}
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded bg-muted">
        <div
          className={cn(
            'h-full',
            heat > 0.6 ? 'bg-red-500' : heat > 0.25 ? 'bg-amber-500' : 'bg-emerald-500',
          )}
          style={{ width: `${Math.max(3, heat * 100)}%` }}
        />
      </div>
      <Handle type="source" position={Position.Bottom} className="!opacity-0" />
    </div>
  );
}

const nodeTypes = { plan: PlanBox };

/** Visual explain: plan tree diagram (expensive nodes highlighted), plus tree-table and raw views. */
export function PlanView({ plan }: { plan: ExplainResult }) {
  const { t } = useTranslation();
  const dark = useIsDark();
  const [mode, setMode] = useState<'diagram' | 'table' | 'raw'>('diagram');
  const analyze = useMemo(() => {
    const has = (n: PlanNode): boolean => n.actualTimeMs != null || n.children.some(has);
    return has(plan.root);
  }, [plan]);

  const { nodes, edges, flat } = useMemo(() => {
    const laid = layoutPlan(plan.root);
    const max = Math.max(1e-9, ...laid.nodes.map((l) => selfWeight(l.node, analyze)));
    const nodes: FlowNode[] = laid.nodes.map((l) => ({
      id: l.node.id,
      type: 'plan',
      position: { x: l.x, y: l.y },
      data: { node: l.node, heat: selfWeight(l.node, analyze) / max, analyze },
      draggable: false,
    }));
    const edges: Edge[] = laid.edges.map(([a, b]) => ({
      id: `${a}-${b}`,
      source: a,
      target: b,
      type: 'smoothstep',
    }));
    // Pre-order (parent before children) for the tree table.
    const byId = new Map(laid.nodes.map((l) => [l.node.id, l]));
    const flat: typeof laid.nodes = [];
    const visit = (n: PlanNode) => {
      flat.push(byId.get(n.id)!);
      n.children.forEach(visit);
    };
    visit(plan.root);
    return { nodes, edges, flat };
  }, [plan, analyze]);

  return (
    <div className="flex h-full flex-col" data-testid="plan-view">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs">
        {(['diagram', 'table', 'raw'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={cn(
              'rounded px-2 py-0.5',
              mode === m ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {t(`plan.mode.${m}`)}
          </button>
        ))}
        <span className="ml-auto text-muted-foreground">
          {analyze ? t('plan.analyzed') : t('plan.estimated')}
        </span>
      </div>
      <div className="min-h-0 flex-1">
        {mode === 'diagram' && (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            minZoom={0.1}
            nodesConnectable={false}
            forceColorMode={dark ? 'dark' : 'light'}
            proOptions={{ hideAttribution: true }}
          >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        )}
        {mode === 'table' && (
          <div className="h-full overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-1 font-medium">{t('plan.operation')}</th>
                  <th className="px-2 py-1 font-medium">{t('plan.object')}</th>
                  <th className="px-2 py-1 text-right font-medium">{t('plan.cost')}</th>
                  <th className="px-2 py-1 text-right font-medium">{t('plan.rows')}</th>
                  {analyze && (
                    <th className="px-2 py-1 text-right font-medium">{t('plan.actual')}</th>
                  )}
                  {analyze && (
                    <th className="px-2 py-1 text-right font-medium">{t('plan.time')}</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {flat.map((l) => (
                  <tr key={l.node.id} className="border-t">
                    <td className="px-3 py-1" style={{ paddingLeft: 12 + l.depth * 16 }}>
                      {l.node.operation}
                    </td>
                    <td className="px-2 py-1">{l.node.object}</td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {fmt(l.node.estimatedCost)}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {fmt(l.node.estimatedRows)}
                    </td>
                    {analyze && (
                      <td className="px-2 py-1 text-right tabular-nums">
                        {fmt(l.node.actualRows)}
                      </td>
                    )}
                    {analyze && (
                      <td className="px-2 py-1 text-right tabular-nums">
                        {fmt(l.node.actualTimeMs)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {mode === 'raw' && (
          <pre className="h-full overflow-auto p-3 font-mono text-[11px]">{plan.raw}</pre>
        )}
      </div>
    </div>
  );
}
