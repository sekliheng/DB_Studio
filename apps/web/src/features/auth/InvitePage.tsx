import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MeResponse, Role } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { AuthLayout, FormError } from './AuthLayout';
import { authKeys } from './hooks';

/** Opened from an invitation link: `/invite#<token>`. Creates the account and signs in. */
export function InvitePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [token] = useState(() => window.location.hash.slice(1));
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const invitation = useQuery({
    queryKey: ['invitation'],
    queryFn: () => api<{ email: string; role: Role }>('POST', '/auth/invitation', { token }),
    retry: false,
    staleTime: Infinity,
  });
  const accept = useMutation({
    mutationFn: () =>
      api<MeResponse>('POST', '/auth/accept-invitation', { token, displayName, password }),
    onSuccess: (res) => {
      // Someone else may have been signed in here: drop what was loaded for them.
      qc.clear();
      qc.setQueryData(authKeys.me, res.user);
      void navigate('/', { replace: true });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    accept.mutate();
  };

  return (
    <AuthLayout
      title={t('invite.acceptTitle')}
      subtitle={
        invitation.data && t('invite.acceptHint', { role: t(`user.role.${invitation.data.role}`) })
      }
    >
      <FormError
        message={invitation.error ? t('invite.invalid') : accept.error && accept.error.message}
      />
      {invitation.error && (
        <Link to="/login" className="mt-4 block text-center text-sm text-primary hover:underline">
          {t('auth.signIn')}
        </Link>
      )}
      {invitation.data && (
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">{t('auth.email')}</Label>
            <Input id="email" readOnly autoComplete="username" value={invitation.data.email} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="displayName">{t('auth.displayName')}</Label>
            <Input
              id="displayName"
              required
              autoFocus
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">{t('auth.password')}</Label>
            <Input
              id="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('auth.passwordHint')}</p>
          </div>
          <Button type="submit" className="w-full" disabled={accept.isPending}>
            {t('auth.createAccount')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
