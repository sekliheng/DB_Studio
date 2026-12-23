import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Trash2 } from 'lucide-react';
import { ROLES, type Invitation, type Role } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { copyText } from '@/features/navigator/actions';

const KEY = ['admin', 'invitations'];

/** The token sits in the fragment, which browsers never send to a server. */
const linkFor = (token: string) => `${window.location.origin}/invite#${token}`;

/** Invite people by link: each link creates one account, for one address. */
export function Invitations() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: KEY });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('developer');
  const list = useQuery({
    queryKey: KEY,
    queryFn: async () =>
      (await api<{ invitations: Invitation[] }>('GET', '/invitations')).invitations,
  });
  const create = useMutation({
    mutationFn: (body: { email: string; role: Role }) =>
      api<{ invitation: Invitation; token: string }>('POST', '/invitations', body),
    onSuccess: () => {
      setEmail('');
      return onSuccess();
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/invitations/${id}`),
    onSuccess: () => {
      create.reset();
      return onSuccess();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ email, role });
  };

  return (
    <section className="mt-8 max-w-3xl space-y-3">
      <h2 className="text-sm font-semibold">{t('invite.title')}</h2>
      <form onSubmit={submit} className="flex gap-2">
        <Input
          type="email"
          required
          className="max-w-xs"
          aria-label={t('invite.email')}
          placeholder={t('invite.email')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Select
          aria-label={t('invite.role')}
          className="w-32"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`user.role.${r}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" disabled={create.isPending}>
          {t('invite.create')}
        </Button>
      </form>
      <ErrorBox error={create.error ?? revoke.error ?? list.error} />
      {create.data && (
        <div className="space-y-1.5 rounded-md border border-primary/40 bg-primary/5 p-3">
          <p className="text-xs">{t('invite.linkHint', { email: create.data.invitation.email })}</p>
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label={t('invite.link')}
              className="font-mono text-xs"
              value={linkFor(create.data.token)}
              onFocus={(e) => e.target.select()}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyText(linkFor(create.data.token), t('invite.copied'))}
            >
              <Copy /> {t('invite.copy')}
            </Button>
          </div>
        </div>
      )}
      {Boolean(list.data?.length) && (
        <ul className="divide-y rounded-md border text-sm" aria-label={t('invite.pending')}>
          {list.data!.map((i) => (
            <li key={i.id} className="flex items-center gap-3 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">{i.email}</span>
              <span className="text-xs text-muted-foreground">{t(`user.role.${i.role}`)}</span>
              <span className="text-xs text-muted-foreground">
                {t('invite.expires', { date: new Date(i.expiresAt).toLocaleDateString() })}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('invite.revoke', { email: i.email })}
                onClick={() => revoke.mutate(i.id)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
