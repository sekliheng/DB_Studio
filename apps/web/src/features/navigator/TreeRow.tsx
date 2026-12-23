import type { DragEvent, ReactNode } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import { useNavigator } from '@/stores/navigator';

export interface TreeRowProps {
  nodeId: string;
  depth: number;
  icon: ReactNode;
  label: ReactNode;
  title?: string;
  suffix?: ReactNode;
  expandable?: boolean;
  loading?: boolean;
  onSelect?(): void;
  onActivate?(): void;
  menu?: ReactNode;
  /** Left color band (connection color / production). */
  band?: string | null;
  drag?: {
    draggable?: boolean;
    onDragStart?(e: DragEvent): void;
    onDragOver?(e: DragEvent): void;
    onDrop?(e: DragEvent): void;
  };
  children?: ReactNode;
}

/** One row of the navigator tree. Expansion state lives in the navigator store by node id. */
export function TreeRow({
  nodeId,
  depth,
  icon,
  label,
  title,
  suffix,
  expandable,
  loading,
  onSelect,
  onActivate,
  menu,
  band,
  drag,
  children,
}: TreeRowProps) {
  const expanded = useNavigator((s) => Boolean(s.expanded[nodeId]));
  const selected = useNavigator((s) => s.selectedNodeId === nodeId);
  const toggle = useNavigator((s) => s.toggle);

  const row = (
    <div
      role="treeitem"
      aria-expanded={expandable ? expanded : undefined}
      aria-selected={selected}
      aria-level={depth + 1}
      tabIndex={selected ? 0 : -1}
      title={title}
      data-node-id={nodeId}
      className={cn(
        'relative flex h-6 cursor-default select-none items-center gap-1 pr-2 text-[13px] outline-none',
        selected ? 'tree-row-selected bg-accent text-accent-foreground' : 'hover:bg-muted',
      )}
      style={{ paddingLeft: depth * 14 + 4 }}
      onClick={() => onSelect?.()}
      onDoubleClick={() => (onActivate ? onActivate() : expandable && toggle(nodeId))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onActivate?.();
        if (e.key === 'ArrowRight' && expandable && !expanded) toggle(nodeId, true);
        if (e.key === 'ArrowLeft' && expandable && expanded) toggle(nodeId, false);
      }}
      onContextMenu={() => onSelect?.()}
      {...drag}
    >
      {band && <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: band }} />}
      <button
        type="button"
        tabIndex={-1}
        aria-label={expanded ? 'Collapse' : 'Expand'}
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground',
          !expandable && 'invisible',
        )}
        onClick={(e) => {
          e.stopPropagation();
          toggle(nodeId);
        }}
      >
        {loading ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} />
        )}
      </button>
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {suffix}
    </div>
  );

  return (
    <div role="none">
      {menu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
          <ContextMenuContent>{menu}</ContextMenuContent>
        </ContextMenu>
      ) : (
        row
      )}
      {expandable && expanded && <div role="group">{children}</div>}
    </div>
  );
}

export function TreeMessage({
  depth,
  children,
  tone,
}: {
  depth: number;
  children: ReactNode;
  tone?: 'error' | 'muted';
}) {
  return (
    <div
      className={cn(
        'flex min-h-6 items-center gap-1 py-0.5 pr-2 text-xs',
        tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
      )}
      style={{ paddingLeft: depth * 14 + 24 }}
    >
      {children}
    </div>
  );
}
