import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ReleaseNotes } from './ReleaseNotes';
import { updatesBridge, useUpdates } from './store';

/** "What's new in vX.Y.Z", once, on the first start of a new version. */
export function WhatsNewDialog() {
  const { t } = useTranslation();
  const whatsNew = useUpdates((s) => s.whatsNew);
  if (!whatsNew) return null;
  const close = () => {
    useUpdates.setState({ whatsNew: undefined });
    void updatesBridge()?.whatsNewSeen();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent
        title={t('updates.whatsNew', { version: whatsNew.version })}
        className="max-w-lg"
      >
        <DialogBody className="space-y-3 text-sm">
          <ReleaseNotes html={whatsNew.notes} />
        </DialogBody>
        <DialogFooter>
          <Button onClick={close} autoFocus>
            {t('common.ok')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
