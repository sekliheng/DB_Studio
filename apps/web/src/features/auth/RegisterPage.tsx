import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthLayout, FormError } from './AuthLayout';
import { useAuthConfig, useMe, useRegister } from './hooks';

export function RegisterPage() {
  const { t } = useTranslation();
  const me = useMe();
  const config = useAuthConfig();
  const register = useRegister();
  const [form, setForm] = useState({ displayName: '', email: '', password: '' });

  if (me.data) return <Navigate to="/" replace />;
  const setup = config.data?.needsSetup ?? false;

  if (config.data && !config.data.registrationOpen) {
    return (
      <AuthLayout title={t('auth.createAccount')}>
        <FormError message={t('auth.registrationClosed')} />
        <Link to="/login" className="mt-4 block text-center text-sm text-primary hover:underline">
          {t('auth.signIn')}
        </Link>
      </AuthLayout>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    register.mutate(form);
  };
  const field = (k: keyof typeof form) => ({
    id: k,
    value: form[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value })),
  });

  return (
    <AuthLayout
      title={setup ? t('auth.setupTitle') : t('auth.createAccount')}
      subtitle={setup ? t('auth.setupHint') : undefined}
    >
      <form onSubmit={submit} className="space-y-4">
        <FormError message={register.error?.message} />
        <div className="space-y-1.5">
          <Label htmlFor="displayName">{t('auth.displayName')}</Label>
          <Input required autoComplete="name" {...field('displayName')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">{t('auth.email')}</Label>
          <Input type="email" required autoComplete="username" {...field('email')} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">{t('auth.password')}</Label>
          <Input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            {...field('password')}
          />
          <p className="text-xs text-muted-foreground">{t('auth.passwordHint')}</p>
        </div>
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? t('auth.creatingAccount') : t('auth.createAccount')}
        </Button>
        {!setup && (
          <p className="text-center text-sm text-muted-foreground">
            {t('auth.haveAccount')}{' '}
            <Link to="/login" className="text-primary hover:underline">
              {t('auth.signIn')}
            </Link>
          </p>
        )}
      </form>
    </AuthLayout>
  );
}
