import type { WorkspaceTab } from '@/stores/workspace';
import type { DesignerState } from './state';

export type { DesignAction } from '@dbstudio/shared';

/** Props every designer receives: its workspace tab with typed state. */
export interface WorkspaceTabLike {
  tab: Omit<WorkspaceTab, 'state'> & { state: DesignerState };
}
