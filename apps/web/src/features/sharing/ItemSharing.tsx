import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import type { ItemSharing as Sharing, SharedItemKind } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/lib/toast';
import { openProjectsTab } from './actions';
import { useCanShare, useProjects, useShareItem } from './api';

const NONE = 'none';

/**
 * The project of a saved item: a menu to change it for the person who created the item, and a
 * plain badge for everyone else.
 */
export function ItemSharing({
  kind,
  item,
}: {
  kind: SharedItemKind;
  item: Sharing & { id: string; name: string };
}) {
  const { t } = useTranslation();
  const canShare = useCanShare();
  const projects = useProjects();
  const share = useShareItem();
  if (!canShare) return null;
  const project = projects.data?.find((p) => p.id === item.projectId);
  const badge = project && (
    <span className="max-w-32 truncate rounded bg-primary/10 px-1.5 text-[11px] text-primary">
      {project.name}
    </span>
  );
  if (!item.mine) return badge ?? null;
  const set = (value: string) =>
    share.mutate(
      { kind, id: item.id, projectId: value === NONE ? null : value },
      { onError: (e) => toast.error(e.message) },
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 px-1.5"
          aria-label={t('projects.shareItem', { name: item.name })}
          onClick={(e) => e.stopPropagation()}
        >
          {badge ?? <Users className="text-muted-foreground" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel>{t('projects.shareWith')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={item.projectId ?? NONE} onValueChange={set}>
          <DropdownMenuRadioItem value={NONE}>{t('projects.onlyMe')}</DropdownMenuRadioItem>
          {projects.data
            ?.filter((p) => p.role !== 'viewer' || p.id === item.projectId)
            .map((p) => (
              <DropdownMenuRadioItem key={p.id} value={p.id}>
                {p.name}
              </DropdownMenuRadioItem>
            ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openProjectsTab}>{t('projects.manage')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
