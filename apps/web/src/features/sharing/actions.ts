import { useWorkspace } from '@/stores/workspace';

export const openProjectsTab = () =>
  useWorkspace
    .getState()
    .openTab({ kind: 'projects', title: 'projects.title', translate: true }, { singleton: true });

export const openAuditTab = () =>
  useWorkspace
    .getState()
    .openTab({ kind: 'audit', title: 'audit.title', translate: true }, { singleton: true });
