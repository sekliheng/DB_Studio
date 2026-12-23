import { useWorkspace } from '@/stores/workspace';

/** Open (or focus) the server monitor of a connection. */
export function openMonitor(connectionId: string, name: string): void {
  useWorkspace.getState().openTab({
    id: `monitor-${connectionId}`,
    kind: 'monitor',
    title: name,
    state: { connectionId },
  });
}
