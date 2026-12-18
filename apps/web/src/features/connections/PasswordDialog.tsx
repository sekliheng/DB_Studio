import { useTranslation } from 'react-i18next';
import { PromptDialog } from '@/components/ConfirmDialog';
import { useNavigator } from '@/stores/navigator';
import { useConnection, useOpenConnection } from './api';
import { useQueryClient } from '@tanstack/react-query';

/** Asks for the password of a connection that does not save it. The server keeps it in memory. */
export function PasswordDialog({ id, onClose }: { id: string; onClose(): void }) {
  const { t } = useTranslation();
  const conn = useConnection(id);
  const open = useOpenConnection();
  const toggle = useNavigator((s) => s.toggle);
  const qc = useQueryClient();
  return (
    <PromptDialog
      title={t('connection.passwordTitle', { name: conn?.name ?? '' })}
      label={t('connection.passwordFor', { user: conn?.username ?? '', host: conn?.host ?? '' })}
      type="password"
      confirmLabel={t('connection.connect')}
      pending={open.isPending}
      error={open.error}
      onClose={onClose}
      onSubmit={(password) =>
        open.mutate(
          { id, password },
          {
            onSuccess: () => {
              toggle(`c:${id}`, true);
              void qc.invalidateQueries({ queryKey: ['meta', id] });
              onClose();
            },
          },
        )
      }
    />
  );
}
