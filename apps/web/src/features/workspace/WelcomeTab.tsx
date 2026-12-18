import { useTranslation } from 'react-i18next';
import { Plug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useNavigator } from '@/stores/navigator';
import { useMe } from '@/features/auth/hooks';
import { hasRole } from '@dbstudio/shared';

export function WelcomeTab() {
  const { t } = useTranslation();
  const setDialog = useNavigator((s) => s.setDialog);
  const { data: me } = useMe();
  return (
    <div className="mx-auto max-w-2xl p-10">
      <h1 className="text-xl font-semibold">{t('workspace.welcomeTitle')}</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {t('workspace.welcomeBody')}
      </p>
      {me && hasRole(me.role, 'developer') && (
        <Button className="mt-6" onClick={() => setDialog({ kind: 'connection' })}>
          <Plug /> {t('navigator.newConnection')}
        </Button>
      )}
    </div>
  );
}
