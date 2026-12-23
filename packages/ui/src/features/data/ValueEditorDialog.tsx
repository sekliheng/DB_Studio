import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Upload } from 'lucide-react';
import type { CellValue, WriteValue } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/form';
import { isBinary, toEditText, type EditColumn } from './columns';
import { base64ToBytes, bytesToBase64, hexDump, imageMime } from './binary';

interface Props {
  column: EditColumn;
  value: CellValue | WriteValue | undefined;
  readOnly: boolean;
  onSave(v: WriteValue): void;
  onClose(): void;
}

/** Large editor for long text, JSON and binary values. */
export function ValueEditorDialog(p: Props) {
  const { t } = useTranslation();
  const binary = p.column.family === 'binary' || isBinary(p.value);
  return (
    <Dialog open onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent
        title={t('data.valueEditor', { column: p.column.name })}
        description={p.column.dataType}
        className="max-w-3xl"
      >
        {binary ? <BinaryEditor {...p} /> : <TextEditor {...p} />}
      </DialogContent>
    </Dialog>
  );
}

function TextEditor(p: Props) {
  const { t } = useTranslation();
  const json = p.column.family === 'json';
  const initial =
    json && p.value !== null && p.value !== undefined && typeof p.value !== 'string'
      ? JSON.stringify(p.value, null, 2)
      : toEditText(p.value);
  const [text, setText] = useState(initial);
  const jsonError = useMemo(() => {
    if (!json || !text.trim()) return undefined;
    try {
      JSON.parse(text);
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  }, [json, text]);

  return (
    <>
      <DialogBody className="space-y-2">
        <Textarea
          aria-label={p.column.name}
          value={text}
          readOnly={p.readOnly}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          className="h-[50vh] font-mono text-xs"
        />
        {json && (
          <p className={jsonError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
            {jsonError ? t('data.invalidJson', { error: jsonError }) : t('data.validJson')}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        {json && !p.readOnly && (
          <>
            <Button
              variant="ghost"
              disabled={Boolean(jsonError) || !text.trim()}
              onClick={() => setText(JSON.stringify(JSON.parse(text), null, 2))}
            >
              {t('data.formatJson')}
            </Button>
            <Button
              variant="ghost"
              disabled={Boolean(jsonError) || !text.trim()}
              onClick={() => setText(JSON.stringify(JSON.parse(text)))}
            >
              {t('data.compactJson')}
            </Button>
          </>
        )}
        <span className="flex-1" />
        {!p.readOnly && p.column.def?.nullable !== false && (
          <Button variant="ghost" onClick={() => p.onSave(null)}>
            {t('data.setNull')}
          </Button>
        )}
        <Button variant="ghost" onClick={p.onClose}>
          {p.readOnly ? t('common.close') : t('common.cancel')}
        </Button>
        {!p.readOnly && (
          <Button disabled={Boolean(jsonError)} onClick={() => p.onSave(text)}>
            {t('common.save')}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

function BinaryEditor(p: Props) {
  const { t } = useTranslation();
  const [value, setValue] = useState<WriteValue | undefined>(p.value as WriteValue | undefined);
  const file = useRef<HTMLInputElement>(null);
  const bytes = useMemo(
    () => (isBinary(value) ? base64ToBytes(value.$binary) : new Uint8Array()),
    [value],
  );
  const mime = imageMime(bytes);
  const dataUrl = mime && isBinary(value) ? `data:${mime};base64,${value.$binary}` : undefined;

  const download = () => {
    const blob = new Blob([bytes.slice().buffer], { type: mime ?? 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${p.column.name}.${mime ? mime.split('/')[1] : 'bin'}`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <DialogBody className="space-y-3">
        <p className="text-xs text-muted-foreground">
          {value === null ? 'NULL' : t('data.bytes', { count: bytes.length })}
          {mime && ` · ${mime}`}
        </p>
        {dataUrl && (
          <img
            src={dataUrl}
            alt={p.column.name}
            className="max-h-64 rounded border bg-muted object-contain"
          />
        )}
        <pre
          data-testid="hex-view"
          className="max-h-[40vh] overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] leading-snug"
        >
          {bytes.length ? hexDump(bytes) : '—'}
        </pre>
        <input
          ref={file}
          type="file"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setValue({ $binary: bytesToBase64(new Uint8Array(await f.arrayBuffer())) });
          }}
        />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={!bytes.length} onClick={download}>
          <Download /> {t('data.download')}
        </Button>
        {!p.readOnly && (
          <Button variant="ghost" onClick={() => file.current?.click()}>
            <Upload /> {t('data.upload')}
          </Button>
        )}
        <span className="flex-1" />
        {!p.readOnly && p.column.def?.nullable !== false && (
          <Button variant="ghost" onClick={() => p.onSave(null)}>
            {t('data.setNull')}
          </Button>
        )}
        <Button variant="ghost" onClick={p.onClose}>
          {p.readOnly ? t('common.close') : t('common.cancel')}
        </Button>
        {!p.readOnly && (
          <Button disabled={value === p.value} onClick={() => p.onSave(value ?? null)}>
            {t('common.save')}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
