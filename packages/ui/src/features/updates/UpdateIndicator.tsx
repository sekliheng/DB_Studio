import { useTranslation } from 'react-i18next';
import { Download, RotateCw } from 'lucide-react';
import { useUpdates } from './store';

/** Status bar item while an update is offered, downloading or ready to install. */
export function UpdateIndicator() {
  const { t } = useTranslation();
  const state = useUpdates((s) => s.snapshot?.state);
  const setOpen = useUpdates((s) => s.setOpen);
  if (!state) return null;
  let label: string;
  if (state.kind === 'available')
    label = t('updates.indicator.available', { version: state.version });
  else if (state.kind === 'downloading')
    label = t('updates.indicator.downloading', { percent: Math.round(state.percent) });
  else if (state.kind === 'downloaded') label = t('updates.indicator.ready');
  else return null;
  const Icon = state.kind === 'downloaded' ? RotateCw : Download;
  return (
    <button
      type="button"
      className="flex items-center gap-1 rounded px-1 text-primary hover:bg-accent"
      onClick={() => setOpen(true)}
      data-testid="update-indicator"
    >
      <Icon className="size-3" /> {label}
    </button>
  );
}
