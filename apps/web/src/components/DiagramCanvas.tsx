import type { ReactNode } from 'react';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
  type ReactFlowProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useIsDark } from '@/lib/useIsDark';

/**
 * The shared diagram surface (ER models, the visual query builder, visual explain): React Flow
 * with the app's theme, a grid background, zoom controls and an optional minimap. Callers own
 * nodes and edges; `children` render inside the flow (panels, toolbars). Global key bindings are
 * off: the canvas sits next to editors and inputs.
 */
export function DiagramCanvas<N extends Node, E extends Edge>({
  minimap = true,
  children,
  label,
  ...props
}: ReactFlowProps<N, E> & { minimap?: boolean; children?: ReactNode; label: string }) {
  const dark = useIsDark();
  return (
    <div className="h-full w-full" role="application" aria-label={label}>
      <ReactFlow<N, E>
        forceColorMode={dark ? 'dark' : 'light'}
        minZoom={0.1}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        // React Flow watches these keys on the whole page and cancels them, which would take
        // Space, Shift and Ctrl/Cmd+A away from the SQL editor and form fields next to it.
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        panActivationKeyCode={null}
        zoomActivationKeyCode={null}
        {...props}
      >
        <Background gap={16} size={1} />
        <Controls showInteractive={false} />
        {minimap && <MiniMap pannable zoomable className="!bg-panel" />}
        {children}
      </ReactFlow>
    </div>
  );
}
