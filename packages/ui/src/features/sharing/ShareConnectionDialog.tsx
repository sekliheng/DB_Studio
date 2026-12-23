import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, UserRound, Users } from 'lucide-react';
import { SHARE_LEVELS, type ShareLevel } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorBox } from '@/components/ErrorBox';
import { useConnection } from '@/features/connections/api';
import { useConnectionShares, useProjects } from './api';

const PERSON = 'person';

/** Who else may use this connection, and how. */
export function ShareConnectionDialog({ id, onClose }: { id: string; onClose(): void }) {
  const { t } = useTranslation();
  const conn = useConnection(id);
  const projects = useProjects();
  const { list, set, remove } = useConnectionShares(id);
  const [target, setTarget] = useState(PERSON);
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<ShareLevel>('view');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    set.mutate(target === PERSON ? { email, level } : { projectId: target, level }, {
      onSuccess: () => setEmail(''),
    });
  };
  const levelOptions = SHARE_LEVELS.map((l) => (
    <option key={l} value={l}>
      {t(`sharing.levels.${l}`)}
    </option>
  ));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('sharing.title', { name: conn?.name ?? '' })}
        description={t('sharing.hint')}
        className="max-w-xl"
      >
        <DialogBody className="space-y-4">
          <form onSubmit={submit} className="flex items-center gap-2">
            <Select
              aria-label={t('sharing.with')}
              className="w-36"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value={PERSON}>{t('sharing.person')}</option>
              {projects.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            {target === PERSON && (
              <Input
                type="email"
                required
                autoFocus
                className="flex-1"
                aria-label={t('sharing.email')}
                placeholder={t('sharing.email')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
            <Select
              aria-label={t('sharing.level')}
              className={target === PERSON ? 'w-28' : 'w-auto flex-1'}
              value={level}
              onChange={(e) => setLevel(e.target.value as ShareLevel)}
            >
              {levelOptions}
            </Select>
            <Button type="submit" disabled={set.isPending}>
              {t('sharing.share')}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">{t(`sharing.levelHints.${level}`)}</p>
          <ErrorBox error={set.error ?? remove.error ?? list.error} />
          <ul className="divide-y rounded-md border text-sm" aria-label={t('sharing.list')}>
            {list.data?.shares.map((s) => {
              const name = s.user?.displayName ?? s.project?.name ?? '';
              const Icon = s.user ? UserRound : Users;
              return (
                <li key={s.id} className="flex items-center gap-2 px-3 py-1.5">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">
                    {name}
                    {s.user && (
                      <span className="ml-2 text-xs text-muted-foreground">{s.user.email}</span>
                    )}
                  </span>
                  <Select
                    aria-label={t('sharing.levelOf', { name })}
                    className="h-7 w-28 text-xs"
                    value={s.level}
                    disabled={set.isPending}
                    onChange={(e) =>
                      set.mutate({
                        ...(s.user ? { email: s.user.email } : { projectId: s.project!.id }),
                        level: e.target.value as ShareLevel,
                      })
                    }
                  >
                    {levelOptions}
                  </Select>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('sharing.stop', { name })}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(s.id)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
            {list.data?.shares.length === 0 && (
              <li className="px-3 py-2 text-xs text-muted-foreground">{t('sharing.none')}</li>
            )}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
