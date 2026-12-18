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

/** Renders the open import / export / transfer wizard. */
export function WizardHost() {
  const wizard = useJobsUi((s) => s.wizard);
  const close = useJobsUi((s) => s.closeWizard);
  if (!wizard) return null;
  return (
    <Suspense fallback={null}>
      {wizard.kind === 'export' && <ExportWizard init={wizard} onClose={close} />}
      {wizard.kind === 'import' && <ImportWizard init={wizard} onClose={close} />}
      {wizard.kind === 'transfer' && <TransferWizard init={wizard} onClose={close} />}
    </Suspense>
  );
}
