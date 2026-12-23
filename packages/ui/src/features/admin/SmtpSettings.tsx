import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SmtpSettings } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useSmtp, useSmtpActions } from '@/features/automation/api';
import { toast } from '@/lib/toast';

/** Admin settings: the mail server that sends automation notifications. */
export function SmtpSection() {
  const { t } = useTranslation();
  const smtp = useSmtp();
  return (
    <section className="space-y-3 border-t pt-4">
      <div>
        <h2 className="text-base font-semibold">{t('settings.smtp.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('settings.smtp.body')}</p>
      </div>
      <ErrorBox error={smtp.error} />
      {smtp.data !== undefined && <SmtpForm initial={smtp.data} />}
    </section>
  );
}

function SmtpForm({ initial }: { initial: SmtpSettings | null }) {
  const { t } = useTranslation();
  const [v, setV] = useState({
    host: initial?.host ?? '',
    port: initial?.port ?? 587,
    secure: initial?.secure ?? false,
    username: initial?.username ?? '',
    from: initial?.from ?? '',
  });
  // Undefined keeps the saved password, which the server never sends back.
  const [password, setPassword] = useState<string>();
  const [to, setTo] = useState('');
  const { save, test } = useSmtpActions();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { ...v, username: v.username || undefined, password },
          {
            onSuccess: () => {
              setPassword(undefined);
              toast.success(t('settings.saved'));
            },
          },
        );
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('settings.smtp.host')} htmlFor="smtp-host">
          <Input
            id="smtp-host"
            value={v.host}
            onChange={(e) => setV({ ...v, host: e.target.value })}
          />
        </Field>
        <Field label={t('settings.smtp.port')} htmlFor="smtp-port">
          <Input
            id="smtp-port"
            type="number"
            value={v.port}
            onChange={(e) => setV({ ...v, port: Number(e.target.value) })}
          />
        </Field>
        <Field label={t('settings.smtp.username')} htmlFor="smtp-user">
          <Input
            id="smtp-user"
            autoComplete="off"
            value={v.username}
            onChange={(e) => setV({ ...v, username: e.target.value })}
          />
        </Field>
        <Field label={t('settings.smtp.password')} htmlFor="smtp-pass">
          <Input
            id="smtp-pass"
            type="password"
            autoComplete="new-password"
            placeholder={initial?.hasPassword ? t('settings.smtp.keep') : ''}
            value={password ?? ''}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label={t('settings.smtp.from')} htmlFor="smtp-from">
          <Input
            id="smtp-from"
            placeholder="dbstudio@example.com"
            value={v.from}
            onChange={(e) => setV({ ...v, from: e.target.value })}
          />
        </Field>
      </div>
      <Checkbox
        label={t('settings.smtp.secure')}
        checked={v.secure}
        onChange={(e) => setV({ ...v, secure: e.target.checked })}
      />
      <ErrorBox error={save.error ?? test.error} />
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={save.isPending || !v.host || !v.from}>
          {t('common.save')}
        </Button>
        {initial && (
          <>
            <Button type="button" variant="ghost" onClick={() => save.mutate(null)}>
              {t('settings.smtp.remove')}
            </Button>
            <Input
              aria-label={t('settings.smtp.testTo')}
              placeholder={t('settings.smtp.testTo')}
              className="ml-auto w-56"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!to || test.isPending}
              onClick={() =>
                test.mutate(to, { onSuccess: () => toast.success(t('settings.smtp.sent')) })
              }
            >
              {t('settings.smtp.test')}
            </Button>
          </>
        )}
      </div>
    </form>
  );
}
