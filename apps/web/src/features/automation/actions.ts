import { useWorkspace } from '@/stores/workspace';

/** Open (or focus) the Automation tab. */
export function openAutomationsTab(): void {
  useWorkspace
    .getState()
    .openTab(
      { kind: 'automations', title: 'automation.tabTitle', translate: true },
      { singleton: true },
    );
}
