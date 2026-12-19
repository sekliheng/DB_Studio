import { lazy, Suspense } from 'react';
import { useGlobalShortcuts, useCommands } from '@/lib/shortcuts';
import { openOverlay, useOverlay } from '@/stores/ui';
import { useToolbarActions } from './useToolbarActions';

const CommandPalette = lazy(() => import('@/features/palette/CommandPalette'));
const PreferencesDialog = lazy(() => import('@/features/preferences/PreferencesDialog'));

/** The shortcut listener, and the palette and preferences it opens. */
export function OverlayHost() {
  const open = useOverlay((s) => s.open);
  const actions = useToolbarActions();
  useGlobalShortcuts();
  useCommands({
    palette: () => openOverlay('palette'),
    preferences: () => openOverlay('preferences'),
    newQuery: actions.newQuery!,
  });
  const close = () => openOverlay(null);
  return (
    <Suspense fallback={null}>
      {open === 'palette' && <CommandPalette onClose={close} />}
      {open === 'preferences' && <PreferencesDialog onClose={close} />}
    </Suspense>
  );
}
