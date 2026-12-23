import { useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Group, Panel, Separator } from 'react-resizable-panels';
import type { Edge, NodeChangeset } from '@xyflow/react';
import { Eraser, FileInput } from 'lucide-react';
import {
  emptyBuilderQuery,
  JOIN_TYPES,
  type BuilderQuery,
  type BuilderTable,
  type TableStructure,
} from '@dbstudio/shared';
import { isMysqlLike, parseSimpleSelect, type Dialect } from '@dbstudio/sql-tools';
import { DiagramCanvas } from '@/components/DiagramCanvas';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  tableStructureQuery,
  useCapabilities,
  useConnection,
  useObjectsOfTypes,
} from '@/features/connections/api';
import { toast } from '@/lib/toast';
import { builderSql } from './api';
import { readDraggedObject, OBJECT_DRAG_TYPE } from './drag';
import { Criteria } from './Criteria';
import { addJoin, addTable, autoJoin, isSelected, removeTable, toggleColumn } from './edit';
import { BUILDER_NODE_TYPES } from './node-types';
import type { BuilderFlowNode } from './TableNode';

const ref = (t: BuilderTable) => ({ database: t.database, schema: t.schema, name: t.name });

/**
 * Visual query builder: tables on a canvas (joins drawn from foreign keys or by dragging one
 * column onto another), clauses below. Every change renders the SQL into the editor; "From SQL"
 * reads a simple SELECT from the editor back into the builder.
 */
export function BuilderPanel({
  connectionId,
  database,
  schema,
  dialect,
  query,
  onQuery,
  onSql,
  getSql,
}: {
  connectionId: string;
  database?: string;
  schema?: string;
  dialect: Dialect;
  query?: BuilderQuery;
  onQuery(q: BuilderQuery): void;
  onSql(sql: string): void;
  getSql(): string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = query ?? emptyBuilderQuery();
  const conn = useConnection(connectionId);
  const caps = useCapabilities(conn?.engine);
  const [error, setError] = useState<unknown>();
  const seq = useRef(0);
  const path = { database, schema };
  const objects = useObjectsOfTypes(connectionId, path, ['table', 'view'], true);
  const available = objects.flatMap((o) => o.data ?? []);

  const structures = useQueries({
    queries: q.tables.map((tb) => tableStructureQuery(connectionId, ref(tb))),
  });
  const columnsOf = new Map<string, string[] | undefined>(
    q.tables.map((tb, i) => [tb.id, structures[i]?.data?.columns.map((c) => c.name)]),
  );
  const options = q.tables.flatMap((tb) =>
    (columnsOf.get(tb.id) ?? []).map((column) => ({ table: tb.id, column })),
  );

  /** Saves the builder state and renders its SQL into the editor. */
  const apply = (next: BuilderQuery) => {
    onQuery(next);
    if (!next.tables.length) return;
    const n = ++seq.current;
    builderSql(connectionId, next)
      .then((sql) => {
        if (n !== seq.current) return;
        setError(undefined);
        onSql(sql);
      })
      .catch((e: unknown) => n === seq.current && setError(e));
  };

  const add = async (tb: { name: string; schema?: string; database?: string }) => {
    const [withTable, added] = addTable(q, tb);
    const loaded = new Map<string, TableStructure>();
    await Promise.all(
      withTable.tables.map(async (x) => {
        const s = await qc
          .fetchQuery(tableStructureQuery(connectionId, ref(x)))
          .catch(() => undefined);
        if (s) loaded.set(x.id, s);
      }),
    );
    apply(autoJoin(withTable, added, loaded));
  };

  const nodes: BuilderFlowNode[] = q.tables.map((tb, i) => ({
    id: tb.id,
    type: 'table',
    position: { x: tb.x, y: tb.y },
    data: {
      table: tb,
      columns: columnsOf.get(tb.id),
      error: Boolean(structures[i]?.error),
      checked: new Set((columnsOf.get(tb.id) ?? []).filter((c) => isSelected(q, tb.id, c))),
      onToggle: (c: string) => apply(toggleColumn(q, tb.id, c)),
      onRemove: () => apply(removeTable(q, tb.id)),
    },
  }));
  const edges: Edge[] = q.joins.flatMap((j) =>
    j.on.map((p, k) => ({
      id: `${j.id}:${k}`,
      source: j.left,
      sourceHandle: `s:${p.left}`,
      target: j.right,
      targetHandle: `t:${p.right}`,
      label: k === 0 ? t(`builder.joins.${j.type}`) : undefined,
      type: 'smoothstep',
    })),
  );

  const onNodesChange = (changes: NodeChangeset<BuilderFlowNode>) => {
    let moved = false;
    const tables = q.tables.map((tb) => {
      const pos = changes.getForNode(tb.id).find((c) => c.type === 'position' && c.position);
      if (!pos || pos.type !== 'position' || !pos.position) return tb;
      moved = true;
      return { ...tb, x: pos.position.x, y: pos.position.y };
    });
    if (moved) onQuery({ ...q, tables });
  };

  const fromSql = () => {
    const parsed = parseSimpleSelect(getSql(), dialect);
    if (!parsed) {
      toast.error(t('builder.cannotParse'));
      return;
    }
    // Unqualified tables live in the tab's database / schema.
    const mysql = isMysqlLike(dialect);
    parsed.tables = parsed.tables.map((tb) =>
      mysql
        ? { ...tb, database: tb.database ?? database }
        : { ...tb, database: tb.database ?? database, schema: tb.schema ?? schema },
    );
    onQuery(parsed);
  };

  const joinTypes = caps && !caps.fullJoin ? JOIN_TYPES.filter((j) => j !== 'full') : JOIN_TYPES;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="query-builder">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1 text-xs">
        <select
          aria-label={t('builder.addTable')}
          className="h-7 w-48 rounded-md border border-input bg-background px-1.5 text-xs"
          value=""
          onChange={(e) => {
            const o = available.find((x) => x.name === e.target.value);
            if (o) void add({ name: o.name, schema: o.schema, database: o.database });
          }}
        >
          <option value="">{t('builder.addTable')}</option>
          {available.map((o) => (
            <option key={`${o.type}:${o.name}`} value={o.name}>
              {o.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={q.distinct}
            onChange={(e) => apply({ ...q, distinct: e.target.checked })}
          />
          DISTINCT
        </label>
        <label className="flex items-center gap-1">
          {t('builder.limit')}
          <Input
            aria-label={t('builder.limit')}
            inputMode="numeric"
            className="h-7 w-20 text-xs"
            value={q.limit ?? ''}
            onChange={(e) => {
              const n = Number(e.target.value);
              apply({ ...q, limit: e.target.value && n > 0 ? Math.trunc(n) : undefined });
            }}
          />
        </label>
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onClick={fromSql}>
            <FileInput /> {t('builder.fromSql')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onQuery(emptyBuilderQuery())}>
            <Eraser /> {t('builder.clear')}
          </Button>
        </span>
      </div>
      <ErrorBox error={error} />
      <Group orientation="vertical" className="min-h-0 flex-1">
        <Panel id="builder-canvas" defaultSize="60" minSize="20">
          <div
            className="h-full"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(OBJECT_DRAG_TYPE)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={(e) => {
              const d = readDraggedObject(e.dataTransfer);
              if (!d) return;
              e.preventDefault();
              if (d.connectionId !== connectionId) {
                toast.error(t('builder.otherConnection'));
                return;
              }
              void add({
                name: d.object.name,
                schema: d.object.schema,
                database: d.object.database,
              });
            }}
          >
            <DiagramCanvas<BuilderFlowNode, Edge>
              label={t('builder.canvas')}
              minimap={false}
              nodes={nodes}
              edges={edges}
              nodeTypes={BUILDER_NODE_TYPES}
              onNodesChange={onNodesChange}
              onConnect={(c) => {
                if (!c.source || !c.target || c.source === c.target) return;
                const from = c.sourceHandle?.slice(2);
                const to = c.targetHandle?.slice(2);
                if (from && to) apply(addJoin(q, c.source, from, c.target, to));
              }}
            >
              {!q.tables.length && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
                  {t('builder.empty')}
                </div>
              )}
            </DiagramCanvas>
          </div>
        </Panel>
        <Separator className="h-px bg-border outline-none hover:bg-primary data-[separator=active]:bg-primary" />
        <Panel id="builder-criteria" defaultSize="40" minSize="15">
          <Criteria q={q} options={options} joinTypes={joinTypes} onChange={apply} />
        </Panel>
      </Group>
    </div>
  );
}
