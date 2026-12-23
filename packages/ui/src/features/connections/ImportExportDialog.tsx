import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Upload } from 'lucide-react';
import { connectionsExportFileSchema, type ConnectionsExportFile } from '@treedb/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Checkbox, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorBox } from '@/components/ErrorBox';
import { brand } from '@/lib/brand';
import { useExportConnections, useImportConnections } from './api';

function downloadJson(data: unknown, filename: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportExportDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const exp = useExportConnections();
  const imp = useImportConnections();
  const [passphrase, setPassphrase] = useState('');
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [file, setFile] = useState<ConnectionsExportFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('importExport.title')}
        description={t('importExport.description')}
        className="max-w-md"
      >
        <Tabs
          defaultValue="export"
          className="flex flex-col"
          onValueChange={() => setPassphrase('')}
        >
          <TabsList className="px-4 pt-1">
            <TabsTrigger value="export">{t('importExport.export')}</TabsTrigger>
            <TabsTrigger value="import">{t('importExport.import')}</TabsTrigger>
          </TabsList>
          <TabsContent value="export">
            <DialogBody className="space-y-3">
              <Field
                label={t('importExport.passphrase')}
                htmlFor="exp-pass"
                hint={t('importExport.passphraseHint')}
              >
                <Input
                  id="exp-pass"
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
              </Field>
              <Checkbox
                label={t('importExport.includeSecrets')}
                checked={includeSecrets}
                onChange={(e) => setIncludeSecrets(e.target.checked)}
              />
              <ErrorBox error={exp.error} />
            </DialogBody>
            <DialogFooter>
              <Button
                disabled={passphrase.length < 8 || exp.isPending}
                onClick={() =>
                  exp.mutate(
                    { passphrase, includeSecrets },
                    {
                      onSuccess: (data) =>
                        downloadJson(data, `${brand.filePrefix}-connections.json`),
                    },
                  )
                }
              >
                <Download /> {t('importExport.download')}
              </Button>
            </DialogFooter>
          </TabsContent>
          <TabsContent value="import">
            <DialogBody className="space-y-3">
              <Field label={t('importExport.file')}>
                <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
                  <Upload /> {file ? t('importExport.fileChosen') : t('importExport.chooseFile')}
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  aria-label={t('importExport.file')}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const parsed = connectionsExportFileSchema.safeParse(
                      JSON.parse(await f.text().catch(() => 'null')),
                    );
                    setFile(parsed.success ? parsed.data : null);
                    setFileError(parsed.success ? null : t('importExport.badFile'));
                  }}
                />
              </Field>
              <Field label={t('importExport.passphrase')} htmlFor="imp-pass">
                <Input
                  id="imp-pass"
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
              </Field>
              <ErrorBox error={fileError ?? imp.error} />
              {imp.isSuccess && (
                <p className="text-sm text-emerald-600">
                  {t('importExport.imported', { count: imp.data.imported })}
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button
                disabled={!file || !passphrase || imp.isPending}
                onClick={() => file && imp.mutate({ file, passphrase })}
              >
                {t('importExport.import')}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
