import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { PROJECT_ROLES, type ProjectDetail, type ProjectRole } from '@dbstudio/shared';
import { ConfirmDialog, PromptDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useMe } from '@/features/auth/hooks';
import { useProject, useProjectMutations } from './api';

type Asking = 'rename' | 'delete' | 'leave' | undefined;

/** One project: its members, and the items and connections shared in it. */
export function ProjectView({ id }: { id: string }) {
  const { t } = useTranslation();
  const me = useMe();
  const project = useProject(id);
  const m = useProjectMutations();
  const [asking, setAsking] = useState<Asking>();
  const close = () => setAsking(undefined);
  const p = project.data;
  if (!p) return <ErrorBox error={project.error} />;
  const owner = p.role === 'owner';

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex items-center gap-2">
        <h1 className="mr-auto text-base font-semibold">{p.name}</h1>
        {owner ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setAsking('rename')}>
              <Pencil /> {t('projects.rename')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAsking('delete')}>
              <Trash2 /> {t('common.delete')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setAsking('leave')}>
            {t('projects.leave')}
          </Button>
        )}
      </div>
      <Members project={p} />
      <Contents project={p} />

      {asking === 'rename' && (
        <PromptDialog
          title={t('projects.rename')}
          label={t('projects.name')}
          initial={p.name}
          confirmLabel={t('common.save')}
          pending={m.rename.isPending}
          error={m.rename.error}
          onClose={close}
          onSubmit={(name) => m.rename.mutate({ id, name }, { onSuccess: close })}
        />
      )}
      {asking === 'delete' && (
        <ConfirmDialog
          title={t('projects.deleteTitle')}
          confirmLabel={t('common.delete')}
          destructive
          pending={m.remove.isPending}
          error={m.remove.error}
          onClose={close}
          onConfirm={() => m.remove.mutate(id, { onSuccess: close })}
        >
          <p>{t('projects.deleteConfirm', { name: p.name })}</p>
        </ConfirmDialog>
      )}
      {asking === 'leave' && me.data && (
        <ConfirmDialog
          title={t('projects.leave')}
          confirmLabel={t('projects.leave')}
          destructive
          pending={m.removeMember.isPending}
          error={m.removeMember.error}
          onClose={close}
          onConfirm={() => m.removeMember.mutate({ id, userId: me.data!.id }, { onSuccess: close })}
        >
          <p>{t('projects.leaveConfirm', { name: p.name })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Members({ project: p }: { project: ProjectDetail }) {
  const { t } = useTranslation();
  const { setMember, removeMember } = useProjectMutations();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ProjectRole>('viewer');
  const owner = p.role === 'owner';
  const roles = PROJECT_ROLES.map((r) => (
    <option key={r} value={r}>
      {t(`projects.roles.${r}`)}
    </option>
  ));
  const add = (e: FormEvent) => {
    e.preventDefault();
    setMember.mutate({ id: p.id, email, role }, { onSuccess: () => setEmail('') });
  };
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{t('projects.members')}</h2>
      {owner && (
        <form onSubmit={add} className="flex gap-2">
          <Input
            type="email"
            required
            className="max-w-xs"
            aria-label={t('sharing.email')}
            placeholder={t('sharing.email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Select
            aria-label={t('projects.role')}
            className="w-28"
            value={role}
            onChange={(e) => setRole(e.target.value as ProjectRole)}
          >
            {roles}
          </Select>
          <Button type="submit" disabled={setMember.isPending}>
            {t('projects.addMember')}
          </Button>
        </form>
      )}
      <ErrorBox error={setMember.error ?? removeMember.error} />
      <ul className="divide-y rounded-md border text-sm" aria-label={t('projects.members')}>
        <li className="flex items-center gap-2 px-3 py-1.5">
          <span className="flex-1">{p.ownerName}</span>
          <span className="text-xs text-muted-foreground">{t('projects.roles.owner')}</span>
        </li>
        {p.people.map((x) => (
          <li key={x.userId} className="flex items-center gap-2 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate">
              {x.displayName}
              <span className="ml-2 text-xs text-muted-foreground">{x.email}</span>
            </span>
            {owner ? (
              <>
                <Select
                  aria-label={t('projects.roleOf', { name: x.displayName })}
                  className="h-7 w-28 text-xs"
                  value={x.role}
                  onChange={(e) =>
                    setMember.mutate({
                      id: p.id,
                      email: x.email,
                      role: e.target.value as ProjectRole,
                    })
                  }
                >
                  {roles}
                </Select>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('projects.removeMember', { name: x.displayName })}
                  onClick={() => removeMember.mutate({ id: p.id, userId: x.userId })}
                >
                  <Trash2 />
                </Button>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">{t(`projects.roles.${x.role}`)}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Contents({ project: p }: { project: ProjectDetail }) {
  const { t } = useTranslation();
  const rows = [
    ...p.connections.map((c) => ({
      key: `connection-${c.id}`,
      kind: t('projects.kinds.connection'),
      name: c.name,
      info: t(`sharing.levels.${c.level}`),
    })),
    ...p.items.map((i) => ({
      key: `${i.kind}-${i.id}`,
      kind: t(`projects.kinds.${i.kind}`),
      name: i.name,
      info: i.ownerName,
    })),
  ];
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{t('projects.contents')}</h2>
      {rows.length ? (
        <ul className="divide-y rounded-md border text-sm" aria-label={t('projects.contents')}>
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-3 px-3 py-1.5">
              <span className="w-28 text-xs text-muted-foreground">{r.kind}</span>
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="text-xs text-muted-foreground">{r.info}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">{t('projects.contentsHint')}</p>
    </section>
  );
}
