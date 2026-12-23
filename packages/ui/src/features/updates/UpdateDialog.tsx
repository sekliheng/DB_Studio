import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Download, ExternalLink, Loader2, RotateCw } from 'lucide-react';
import type { UpdateState } from '@treedb/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { releaseWorkspace } from '@/stores/workspace-sync';
import { ReleaseNotes } from './ReleaseNotes';
import { updatesBridge, useUpdates } from './store';
import { useUnsavedWork } from './unsaved';

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

/** The update dialog: check result, release notes, download progress, restart. */
export function UpdateDialog() {
  const open = useUpdates((s) => s.open);
  const snapshot = useUpdates((s) => s.snapshot);
  const setOpen = useUpdates((s) => s.setOpen);
  if (!open || !snapshot || snapshot.state.kind === 'idle') return null;
  return <UpdateDialogBody state={snapshot.state} onClose={() => setOpen(false)} />;
}

function UpdateDialogBody({ state, onClose }: { state: UpdateState; onClose(): void }) {
  const { t } = useTranslation();
  const bridge = updatesBridge()!;
  const unsavedWork = useUnsavedWork();
  const [busy, setBusy] = useState<string[] | null>(null);

  // "Later" on an offer or a result: close and forget it until the next check.
  const later = () => {
    void bridge.later();
    onClose();
  };
  const restart = async () => {
    await releaseWorkspace(); // tabs and layout come back after the restart
    await bridge.install();
  };
  const askRestart = () => {
    const work = unsavedWork();
    if (work.length) setBusy(work);
    else void restart();
  };

  if (busy)
    return (
      <ConfirmDialog
        title={t('updates.busy.title')}
        confirmLabel={t('updates.restartAnyway')}
        onConfirm={() => void restart()}
        onClose={() => setBusy(null)}
      >
        <p>{t('updates.busy.body')}</p>
        <ul className="list-disc pl-5">
          {busy.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </ConfirmDialog>
    );

  let title: string;
  let body: React.ReactNode;
  let footer: React.ReactNode;
  switch (state.kind) {
    case 'checking':
      title = t('updates.title');
      body = (
        <p className="flex items-center gap-2">
          <Loader2 className="size-4 animate-spin" /> {t('updates.checking')}
        </p>
      );
      footer = (
        <Button variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
      );
      break;
    case 'none':
      title = t('updates.title');
      body = (
        <p className="flex items-center gap-2">
          <CheckCircle2 className="size-4 text-primary" />
          {t('updates.latest', { version: state.version })}
        </p>
      );
      footer = <Button onClick={later}>{t('common.ok')}</Button>;
      break;
    case 'available':
      title = t('updates.availableTitle', { version: state.version });
      body = (
        <>
          <p>{t('updates.availableBody', { current: state.current, version: state.version })}</p>
          {!state.canInstall && (
            <p className="rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300">
              {t('updates.notifyOnly')}
            </p>
          )}
          <ReleaseNotes html={state.notes} />
        </>
      );
      footer = (
        <>
          <Button variant="ghost" onClick={() => void bridge.skip(state.version).then(onClose)}>
            {t('updates.skip')}
          </Button>
          <Button variant="outline" onClick={later}>
            {t('updates.later')}
          </Button>
          {state.canInstall ? (
            <Button onClick={() => void bridge.download()} autoFocus>
              <Download /> {t('updates.downloadInstall')}
            </Button>
          ) : (
            <Button onClick={() => void bridge.openDownloadPage().then(later)} autoFocus>
              <ExternalLink /> {t('updates.openDownloadPage')}
            </Button>
          )}
        </>
      );
      break;
    case 'downloading': {
      const percent = Math.max(0, Math.min(100, state.percent));
      title = t('updates.downloadingTitle', { version: state.version });
      body = (
        <>
          <div
            role="progressbar"
            aria-label={t('updates.progress')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(percent)}
            className="h-2 overflow-hidden rounded bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {t('updates.progressText', {
              percent: Math.round(percent),
              done: mb(state.transferred),
              total: mb(state.total),
              speed: mb(state.bytesPerSecond),
            })}
          </p>
          <p className="text-xs text-muted-foreground">{t('updates.keepWorking')}</p>
        </>
      );
      footer = (
        <>
          <Button variant="ghost" onClick={() => void bridge.cancel()}>
            {t('common.cancel')}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t('updates.hide')}
          </Button>
        </>
      );
      break;
    }
    case 'downloaded':
      title = t('updates.readyTitle');
      body = <p>{t('updates.readyBody', { version: state.version })}</p>;
      footer = (
        <>
          <Button variant="outline" onClick={onClose}>
            {t('updates.later')}
          </Button>
          <Button onClick={askRestart} autoFocus>
            <RotateCw /> {t('updates.restartNow')}
          </Button>
        </>
      );
      break;
    case 'error':
      title = t('updates.errorTitle');
      body = (
        <p role="alert" className="flex items-start gap-2 text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{state.message}</span>
        </p>
      );
      footer = (
        <>
          <Button variant="ghost" onClick={later}>
            {t('common.close')}
          </Button>
          <Button variant="outline" onClick={() => void bridge.openDownloadPage()}>
            <ExternalLink /> {t('updates.openDownloadPage')}
          </Button>
          <Button
            onClick={() =>
              void (state.stage === 'install'
                ? bridge.install()
                : state.stage === 'download'
                  ? bridge.download()
                  : bridge.check())
            }
          >
            {t('updates.retry')}
          </Button>
        </>
      );
      break;
    default:
      return null;
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} className="max-w-lg">
        <DialogBody className="space-y-3 text-sm" data-testid="update-dialog">
          {body}
        </DialogBody>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
