import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { updatesBridge, useUpdates } from './store';

/** Settings › Updates. Only in the desktop app (the bridge exists). */
export function UpdatesSection() {
  const { t } = useTranslation();
  const snapshot = useUpdates((s) => s.snapshot);
  const bridge = updatesBridge();
  if (!bridge || !snapshot) return null;
  const s = snapshot.settings;
  const save = (patch: Parameters<typeof bridge.setSettings>[0]) =>
    void bridge.setSettings(patch).then((next) => useUpdates.setState({ snapshot: next }));
  const checking = snapshot.state.kind === 'checking';
  return (
    <section aria-labelledby="updates-title" className="space-y-3">
      <div>
        <h2 id="updates-title" className="text-base font-semibold">
          {t('updates.settings.title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('updates.settings.body', { version: snapshot.current })}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Checkbox
          label={t('updates.settings.autoCheck')}
          checked={s.autoCheck}
          onChange={(e) => save({ autoCheck: e.target.checked })}
        />
        <Checkbox
          label={t('updates.settings.autoDownload')}
          checked={s.autoDownload}
          disabled={!snapshot.canInstall}
          onChange={(e) => save({ autoDownload: e.target.checked })}
        />
        <Checkbox
          label={t('updates.settings.includeBeta')}
          checked={s.includeBeta}
          onChange={(e) => save({ includeBeta: e.target.checked })}
        />
      </div>
      {!snapshot.canInstall && (
        <p className="text-xs text-muted-foreground">{t('updates.settings.notifyOnly')}</p>
      )}
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          variant="outline"
          disabled={checking}
          onClick={() => {
            useUpdates.setState({ open: true });
            void bridge.check();
          }}
        >
          {t('updates.settings.checkNow')}
        </Button>
        <span className="text-xs text-muted-foreground" data-testid="updates-last-checked">
          {s.lastChecked
            ? t('updates.settings.lastChecked', { when: new Date(s.lastChecked).toLocaleString() })
            : t('updates.settings.neverChecked')}
        </span>
      </div>
      <div className="text-xs">
        <span className="font-medium">{t('updates.settings.skipped')}</span>{' '}
        {s.skipped.length ? (
          <>
            {s.skipped.join(', ')}{' '}
            <Button size="sm" variant="link" onClick={() => save({ skipped: [] })}>
              {t('updates.settings.reset')}
            </Button>
          </>
        ) : (
          <span className="text-muted-foreground">{t('updates.settings.noneSkipped')}</span>
        )}
      </div>
    </section>
  );
}
