import { memo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { X } from 'lucide-react';
import type { BuilderTable } from '@dbstudio/shared';
import { cn } from '@/lib/utils';

export type TableNodeData = {
  table: BuilderTable;
  columns?: string[];
  error?: boolean;
  checked: Set<string>;
  onToggle(column: string): void;
  onRemove(): void;
};
export type BuilderFlowNode = Node<TableNodeData, 'table'>;

/** A table on the builder canvas: tick columns to select them, drag a column to another to join. */
export const TableNode = memo(function TableNode({
  id,
  data,
  selected,
}: NodeProps<BuilderFlowNode>) {
  const { t } = useTranslation();
  const { table, columns, checked } = data;
  // Column handles appear once the structure loads: measure them so join edges can attach.
  const updateInternals = useUpdateNodeInternals();
  useEffect(() => updateInternals(id), [id, columns, updateInternals]);
  return (
    <div
      data-testid="builder-table"
      data-name={table.alias || table.name}
      className={cn(
        'w-52 overflow-hidden rounded-md border bg-background text-[11px] shadow-sm',
        selected ? 'border-primary' : 'border-border',
      )}
    >
      <div className="flex items-center gap-1 border-b bg-panel px-2 py-1 font-semibold">
        <span className="truncate">
          {table.name}
          {table.alias && <span className="font-normal text-muted-foreground"> {table.alias}</span>}
        </span>
        <button
          type="button"
          className="nodrag ml-auto rounded p-0.5 text-muted-foreground hover:bg-accent"
          aria-label={t('builder.removeTable', { name: table.alias || table.name })}
          onClick={data.onRemove}
        >
          <X className="size-3" />
        </button>
      </div>
      <ul className="nowheel max-h-64 overflow-auto py-0.5">
        {!columns && (
          <li className="px-2 py-1 text-muted-foreground">
            {data.error ? t('builder.columnsFailed') : t('common.loading')}
          </li>
        )}
        {columns?.map((c) => (
          <li key={c} className="relative flex h-5 items-center gap-1 px-2">
            <Handle
              type="target"
              id={`t:${c}`}
              position={Position.Left}
              className="!size-2 !border-0 !bg-muted-foreground/50"
            />
            <label className="nodrag flex min-w-0 items-center gap-1">
              <input
                type="checkbox"
                aria-label={`${table.alias || table.name}.${c}`}
                checked={checked.has(c)}
                onChange={() => data.onToggle(c)}
              />
              <span className="truncate font-mono">{c}</span>
            </label>
            <Handle
              type="source"
              id={`s:${c}`}
              position={Position.Right}
              className="!size-2 !border-0 !bg-primary/60"
            />
          </li>
        ))}
      </ul>
    </div>
  );
});
