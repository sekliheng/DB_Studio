import { useTranslation } from 'react-i18next';
import { Monitor, Moon, ScrollText, Settings, SlidersHorizontal, Sun } from 'lucide-react';
import { hasRole } from '@treedb/shared';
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
import { useMe } from '@/features/auth/hooks';
import { openAuditTab } from '@/features/audit/actions';
import { useSettings, type Theme } from '@/stores/settings';
import { openOverlay } from '@/stores/ui';
import { useWorkspace } from '@/stores/workspace';

export function UserMenu() {
  const { t } = useTranslation();
  const { data: user } = useMe();
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  const openTab = useWorkspace((s) => s.openTab);
  // One local user, signed in by the app: no user management, no sign-out.
  if (!user) return null;

  const initials = user.displayName
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="ml-2 flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent">
        <span className="sr-only">{t('user.menu')}</span>
        <span
          aria-hidden
          className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary"
        >
          {initials}
        </span>
        <span className="hidden text-left leading-tight lg:block">
          <span className="block text-xs font-medium">{user.displayName}</span>
          <span className="block text-[11px] text-muted-foreground">
            {t(`user.role.${user.role}`)}
          </span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <div className="text-sm font-medium text-foreground">{user.displayName}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('theme.label')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
          <DropdownMenuRadioItem value="light">
            <Sun /> {t('theme.light')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon /> {t('theme.dark')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor /> {t('theme.system')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuItem onSelect={() => openOverlay('preferences')}>
          <SlidersHorizontal /> {t('preferences.title')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openAuditTab}>
          <ScrollText /> {t('audit.title')}
        </DropdownMenuItem>
        {hasRole(user.role, 'admin') && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                openTab(
                  { kind: 'admin-settings', title: 'workspace.settings', translate: true },
                  { singleton: true },
                )
              }
            >
              <Settings /> {t('user.settings')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
