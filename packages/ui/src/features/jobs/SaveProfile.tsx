import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Save } from 'lucide-react';
import type { JobSpec } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/lib/toast';
import { useProfileMutations } from './api';

/** "Save profile" in a wizard footer: names the current settings so they can be run again. */
export function SaveProfile({
  spec,
  profile,
  disabled,
}: {
  spec: JobSpec | undefined;
  profile?: { id: string; name: string };
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { save } = useProfileMutations();
  const [name, setName] = useState<string | null>(null);
  if (name === null)
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || !spec}
        onClick={() => setName(profile?.name ?? '')}
      >
        <Save /> {t('jobs.saveProfile')}
      </Button>
    );
  const submit = () => {
    if (!spec || !name.trim()) return;
    save.mutate(
      { ...spec, name: name.trim(), id: profile?.id },
      {
        onSuccess: (p) => {
          toast.success(t('jobs.profileSaved', { name: p.name }));
          setName(null);
        },
        onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
      },
    );
  };
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t('jobs.profileName')}
        aria-label={t('jobs.profileName')}
        className="h-7 w-48 text-xs"
      />
      <Button size="sm" type="submit" disabled={!name.trim() || save.isPending}>
        {t('common.save')}
      </Button>
      <Button size="sm" variant="ghost" type="button" onClick={() => setName(null)}>
        {t('common.cancel')}
      </Button>
    </form>
  );
}
