import { useNavigator } from '@/stores/navigator';
import { ConnectionDialog } from './ConnectionDialog';
import { ImportExportDialog } from './ImportExportDialog';
import { ShareConnectionDialog } from '@/features/sharing/ShareConnectionDialog';
import { PasswordDialog } from './PasswordDialog';

/** Renders whichever connection dialog the navigator store asks for. */
export function DialogHost() {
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
