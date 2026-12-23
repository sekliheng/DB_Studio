import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Users } from 'lucide-react';
import { PromptDialog } from '@/components/ConfirmDialog';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useProjectMutations, useProjects } from './api';
import { ProjectView } from './ProjectView';

/** Shared projects: the list, and the members and content of the selected one. */
export function ProjectsTab() {
  const { t } = useTranslation();
  const projects = useProjects();
  const { create } = useProjectMutations();
  const [selected, setSelected] = useState<string>();
  const [adding, setAdding] = useState(false);
  const current = projects.data?.find((p) => p.id === selected) ?? projects.data?.[0];

  return (
    <div className="grid h-full min-h-0 grid-cols-[16rem_1fr]">
      <aside className="flex min-h-0 flex-col border-r">
        <div className="flex items-center justify-between border-b px-3 py-1.5">
          <h2 className="text-sm font-semibold">{t('projects.title')}</h2>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> {t('projects.new')}
          </Button>
        </div>
        <ErrorBox error={projects.error} className="m-2" />
        <ul className="min-h-0 flex-1 overflow-auto" aria-label={t('projects.title')}>
          {projects.data?.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                aria-current={p.id === current?.id}
                onClick={() => setSelected(p.id)}
                className={cn(
                  'flex w-full items-center gap-2 border-b px-3 py-2 text-left text-sm hover:bg-accent/60',
                  p.id === current?.id && 'bg-accent',
                )}
              >
                <Users className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {t(`projects.roles.${p.role}`)} · {t('projects.people', { count: p.members })}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="min-h-0 overflow-auto p-4">
        {current ? (
          <ProjectView key={current.id} id={current.id} />
        ) : (
          projects.data && (
            <p className="max-w-prose text-sm text-muted-foreground">{t('projects.empty')}</p>
          )
        )}
      </section>
      {adding && (
        <PromptDialog
          title={t('projects.newTitle')}
          label={t('projects.name')}
          confirmLabel={t('projects.create')}
          pending={create.isPending}
          error={create.error}
          onClose={() => setAdding(false)}
          onSubmit={(name) =>
            create.mutate(name, {
              onSuccess: (p) => {
                setSelected(p.id);
                setAdding(false);
              },
            })
          }
        />
      )}
    </div>
  );
}
