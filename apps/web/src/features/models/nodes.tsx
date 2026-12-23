import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { KeyRound, Link2 } from 'lucide-react';
import type { ModelEntity, ModelNote } from '@dbstudio/shared';
import { ENTITY_WIDTH } from '@dbstudio/sql-tools';
import { cn } from '@/lib/utils';

export type EntityNodeData = {
  entity: ModelEntity;
  logical: boolean;
  /** Columns that are part of an outgoing relationship (foreign keys). */
  fkColumns: Set<string>;
  color?: string;
};
export type EntityFlowNode = Node<EntityNodeData, 'entity'>;
export type NoteFlowNode = Node<{ note: ModelNote }, 'note'>;
export type ModelFlowNode = EntityFlowNode | NoteFlowNode;

const typeText = (c: ModelEntity['columns'][number]) =>
  c.length !== undefined
    ? `${c.dataType}(${c.length})`
    : c.precision !== undefined
      ? `${c.dataType}(${c.precision}${c.scale !== undefined ? `,${c.scale}` : ''})`
      : c.dataType;

/** One table: a coloured header and a row per column. Drag from the right edge to a parent. */
export const EntityNode = memo(function EntityNode({ data, selected }: NodeProps<EntityFlowNode>) {
  const { t } = useTranslation();
  const { entity: e, logical, fkColumns, color } = data;
  return (
    <div
      data-testid="model-entity"
      data-name={e.name}
      style={{ width: ENTITY_WIDTH }}
      className={cn(
        'overflow-hidden rounded-md border bg-background text-[11px] shadow-sm',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-border',
      )}
    >
      <Handle type="target" position={Position.Left} className="!size-2.5 !bg-muted-foreground" />
      <div
        className="truncate border-b px-2 py-1.5 font-semibold"
        style={color ? { backgroundColor: color, color: '#111827' } : undefined}
        title={e.comment}
      >
        {logical ? e.logicalName || e.name : e.name}
      </div>
      <ul className="py-1">
        {e.columns.map((c) => (
          <li key={c.id} className="flex h-6 items-center gap-1 px-2">
            <span className="pk-icon flex w-7 shrink-0 gap-0.5 text-amber-600">
              {c.primaryKey && <KeyRound className="size-3" aria-label={t('model.primaryKey')} />}
              {fkColumns.has(c.id) && (
                <Link2 className="size-3 text-sky-600" aria-label={t('model.foreignKey')} />
              )}
            </span>
            <span className={cn('truncate', !c.nullable && 'font-medium')}>
              {logical ? c.logicalName || c.name : c.name}
            </span>
            {!logical && (
              <span className="ml-auto shrink-0 truncate pl-2 font-mono text-[10px] text-muted-foreground">
                {typeText(c)}
              </span>
            )}
          </li>
        ))}
        {!e.columns.length && (
          <li className="px-2 py-1 text-muted-foreground">{t('model.noColumns')}</li>
        )}
      </ul>
      <Handle
        type="source"
        position={Position.Right}
        className="!size-2.5 !bg-primary"
        title={t('model.dragToRelate')}
      />
    </div>
  );
});

export const NoteNode = memo(function NoteNode({ data, selected }: NodeProps<NoteFlowNode>) {
  const { t } = useTranslation();
  const n = data.note;
  return (
    <div
      data-testid="model-note"
      style={{ width: n.width ?? 200, backgroundColor: n.color ?? '#fef3c7' }}
      className={cn(
        'min-h-12 whitespace-pre-wrap rounded-sm border p-2 text-[11px] text-gray-900 shadow-sm',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-amber-300',
      )}
    >
      {n.text || <span className="text-gray-500">{t('model.emptyNote')}</span>}
    </div>
  );
});
