import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ROLES, type PublicUser, type Role } from '@dbstudio/shared';
import { api } from '@/lib/api';
import { Invitations } from './Invitations';
import { useMe } from '@/features/auth/hooks';
import { FormError } from '@/features/auth/AuthLayout';

export function UsersTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useMe();
  const users = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: async () => (await api<{ users: PublicUser[] }>('GET', '/users')).users,
  });
  const setRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) =>
      api('PATCH', `/users/${id}/role`, { role }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['admin', 'users'] }),
  });

  return (
    <div className="p-6">
      <h1 className="mb-4 text-base font-semibold">{t('admin.usersTitle')}</h1>
      <FormError message={users.error?.message ?? setRole.error?.message} />
      <table className="w-full max-w-3xl border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="py-2 pr-4 font-medium">{t('admin.name')}</th>
            <th className="py-2 pr-4 font-medium">{t('admin.email')}</th>
            <th className="py-2 pr-4 font-medium">{t('admin.role')}</th>
            <th className="py-2 font-medium">{t('admin.created')}</th>
          </tr>
        </thead>
        <tbody>
          {users.data?.map((u) => {
            const self = u.id === me.data?.id;
            return (
              <tr key={u.id} className="border-b">
                <td className="py-2 pr-4">
                  {u.displayName}{' '}
                  {self && (
                    <span className="text-xs text-muted-foreground">({t('admin.you')})</span>
                  )}
                </td>
                <td className="py-2 pr-4 text-muted-foreground">{u.email}</td>
                <td className="py-2 pr-4">
                  <select
                    aria-label={`${t('admin.role')} ${u.email}`}
                    value={u.role}
                    disabled={self || setRole.isPending}
                    onChange={(e) => setRole.mutate({ id: u.id, role: e.target.value as Role })}
                    className="h-7 rounded-md border border-input bg-background px-1.5 text-sm"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`user.role.${r}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-2 text-muted-foreground">
                  {new Date(u.createdAt).toLocaleDateString()}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Invitations />
    </div>
  );
}
