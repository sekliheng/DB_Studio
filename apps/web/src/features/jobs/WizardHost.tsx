import { lazy, Suspense } from 'react';
import { useJobsUi } from './store';

const ExportWizard = lazy(() =>
  import('./ExportWizard').then((m) => ({ default: m.ExportWizard })),
);
const ImportWizard = lazy(() =>
  import('./ImportWizard').then((m) => ({ default: m.ImportWizard })),
);
const TransferWizard = lazy(() =>
  import('./TransferWizard').then((m) => ({ default: m.TransferWizard })),
);

const StructureSyncWizard = lazy(() =>
  import('@/features/sync/StructureSyncWizard').then((m) => ({ default: m.StructureSyncWizard })),
);
const DataSyncWizard = lazy(() =>
  import('@/features/sync/DataSyncWizard').then((m) => ({ default: m.DataSyncWizard })),
);
const BackupWizard = lazy(() =>
  import('@/features/sync/BackupWizard').then((m) => ({ default: m.BackupWizard })),
);
const RestoreWizard = lazy(() =>
  import('@/features/sync/RestoreWizard').then((m) => ({ default: m.RestoreWizard })),
);
const ReverseWizard = lazy(() =>
  import('@/features/models/ReverseWizard').then((m) => ({ default: m.ReverseWizard })),
);
const ModelSyncWizard = lazy(() =>
  import('@/features/models/ModelSyncWizard').then((m) => ({ default: m.ModelSyncWizard })),
);

const GenerateWizard = lazy(() =>
  import('@/features/generate/GenerateWizard').then((m) => ({ default: m.GenerateWizard })),
);

/** Renders the open job wizard. */
export function WizardHost() {
  const wizard = useJobsUi((s) => s.wizard);
  const close = useJobsUi((s) => s.closeWizard);
  if (!wizard) return null;
  return (
    <Suspense fallback={null}>
      {wizard.kind === 'export' && <ExportWizard init={wizard} onClose={close} />}
      {wizard.kind === 'import' && <ImportWizard init={wizard} onClose={close} />}
      {wizard.kind === 'transfer' && <TransferWizard init={wizard} onClose={close} />}
      {wizard.kind === 'structureSync' && <StructureSyncWizard init={wizard} onClose={close} />}
      {wizard.kind === 'dataSync' && <DataSyncWizard init={wizard} onClose={close} />}
      {wizard.kind === 'backup' && <BackupWizard init={wizard} onClose={close} />}
      {wizard.kind === 'restore' && <RestoreWizard init={wizard} onClose={close} />}
      {wizard.kind === 'reverseModel' && <ReverseWizard init={wizard} onClose={close} />}
      {wizard.kind === 'modelSync' && <ModelSyncWizard init={wizard} onClose={close} />}
      {wizard.kind === 'generate' && <GenerateWizard init={wizard} onClose={close} />}
    </Suspense>
  );
}
