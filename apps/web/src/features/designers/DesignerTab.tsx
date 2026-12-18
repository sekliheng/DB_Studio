import type { WorkspaceTab } from '@/stores/workspace';
import { IndexDesigner } from './IndexDesigner';
import {
  EventDesigner,
  RoutineDesigner,
  SequenceDesigner,
  TriggerDesigner,
  ViewDesigner,
} from './ObjectDesigners';
import type { DesignerKind, DesignerState } from './state';
import { TableDesigner } from './TableDesigner';
import type { WorkspaceTabLike } from './types';
import { UserDesigner } from './UserDesigner';

const DESIGNERS: Record<DesignerKind, (p: WorkspaceTabLike) => React.JSX.Element> = {
  table: TableDesigner,
  view: ViewDesigner,
  routine: RoutineDesigner,
  trigger: TriggerDesigner,
  event: EventDesigner,
  sequence: SequenceDesigner,
  index: IndexDesigner,
  user: UserDesigner,
};

/** Workspace tab for every object designer (lazy-loaded: Monaco comes with it). */
export default function DesignerTab({ tab }: { tab: WorkspaceTab }) {
  const state = tab.state as unknown as DesignerState;
  const View = DESIGNERS[state.designer];
  // Remount when the designed object changes (a new object was saved under its name).
  return (
    <View
      key={`${state.name ?? ''}:${state.host ?? ''}:${state.signature ?? ''}`}
      tab={{ ...tab, state }}
    />
  );
}
