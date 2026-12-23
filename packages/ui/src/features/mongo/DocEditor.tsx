import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorBox } from '@/components/ErrorBox';
import { SqlEditor } from '@/components/SqlEditor';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';

/** Edit a document (or type new ones) as shell-style text. */
export function DocEditor({
  title,
  initial,
  onSubmit,
  onClose,
}: {
  title: string;
  initial: string;
  /** Parses the text and opens the preview; rejects with what is wrong. */
  onSubmit(text: string): Promise<void>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(text);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} description={t('mongo.editorHint')} className="max-w-3xl">
        <DialogBody className="space-y-3">
          <div className="h-[50vh] overflow-hidden rounded-md border">
            <SqlEditor
              language="mongo"
              value={text}
              onChange={setText}
              options={{ placeholder: t('mongo.editorPlaceholder') }}
              aria-label={t('mongo.document')}
            />
          </div>
          <ErrorBox error={error} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={busy || text === initial}>
            {t('nosql.preview')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
