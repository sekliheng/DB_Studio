import { useEffect, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { bindWorkspaceToUser } from '@/stores/workspace';
import { useMe } from './hooks';

/** Gate for the app shell; also restores the signed-in user's saved workspace. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const me = useMe();
  const [boundTo, setBoundTo] = useState<string | null>(null);
  const userId = me.data?.id;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void bindWorkspaceToUser(userId).then(() => !cancelled && setBoundTo(userId));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (me.isPending) return <FullScreenMessage text={t('common.loading')} />;
  if (me.isError) return <FullScreenMessage text={t('common.error')} />;
  if (!me.data) return <Navigate to="/login" replace />;
  if (boundTo !== me.data.id) return <FullScreenMessage text={t('common.loading')} />;
  return <>{children}</>;
}

function FullScreenMessage({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}
