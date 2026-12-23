import { useWorkspace } from '@/stores/workspace';
import { useJobsUi, type WizardRequest } from './store';

export function openWizard(w: WizardRequest): void {
  useJobsUi.getState().openWizard(w);
}

/** Open (or focus) the Jobs tab. */
export function openJobsTab(): void {
  useWorkspace
    .getState()
    .openTab({ kind: 'jobs', title: 'jobs.tabTitle', translate: true }, { singleton: true });
}

/** Open (or focus) the Backups tab. */
export function openBackupsTab(): void {
  useWorkspace
    .getState()
    .openTab({ kind: 'backups', title: 'backup.tabTitle', translate: true }, { singleton: true });
}
