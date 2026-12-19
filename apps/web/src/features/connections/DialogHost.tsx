import { lazy, Suspense } from 'react';
import { useNavigator } from '@/stores/navigator';
import { PasswordDialog } from './PasswordDialog';

const ConnectionDialog = lazy(() =>
  import('./ConnectionDialog').then((m) => ({ default: m.ConnectionDialog })),
);
const ImportExportDialog = lazy(() =>
  import('./ImportExportDialog').then((m) => ({ default: m.ImportExportDialog })),
);
const ShareConnectionDialog = lazy(() =>
  import('@/features/sharing/ShareConnectionDialog').then((m) => ({
    default: m.ShareConnectionDialog,
  })),
);

/** Renders whichever connection dialog the navigator store asks for. */
export function DialogHost() {
  return (
    <Suspense fallback={null}>
      <CurrentDialog />
    </Suspense>
  );
}

function CurrentDialog() {
  const dialog = useNavigator((s) => s.dialog);
  const setDialog = useNavigator((s) => s.setDialog);
  const close = () => setDialog(null);
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'connection':
      return <ConnectionDialog key={dialog.id ?? 'new'} id={dialog.id} onClose={close} />;
    case 'password':
      return <PasswordDialog id={dialog.id} onClose={close} />;
    case 'share':
      return <ShareConnectionDialog key={dialog.id} id={dialog.id} onClose={close} />;
    case 'importExport':
      return <ImportExportDialog onClose={close} />;
  }
}
