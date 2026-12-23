import { useWorkspace } from '@/stores/workspace';

export const openAuditTab = () =>
  useWorkspace
    .getState()
    .openTab({ kind: 'audit', title: 'audit.title', translate: true }, { singleton: true });
