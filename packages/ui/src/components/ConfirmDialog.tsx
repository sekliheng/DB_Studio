import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ErrorBox } from './ErrorBox';
import { Trash2 } from 'lucide-react';
import { brand } from '@/lib/brand';

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  destructive,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  error?: unknown;
  onConfirm(): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} className="max-w-md">
        <DialogBody className="space-y-3 text-sm">
          {children}
          <ErrorBox error={error} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={onConfirm}
            disabled={pending}
            autoFocus
          >
            {destructive && brand.id === 'treedb' && <Trash2 />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PromptDialog({
  title,
  label,
  initial = '',
  type = 'text',
  confirmLabel,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial?: string;
  type?: 'text' | 'password';
  confirmLabel: string;
  pending?: boolean;
  error?: unknown;
  onSubmit(value: string): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} className="max-w-sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(value);
          }}
        >
          <DialogBody className="space-y-2">
            <label className="block text-xs text-muted-foreground" htmlFor="prompt-input">
              {label}
            </label>
            <Input
              id="prompt-input"
              type={type}
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <ErrorBox error={error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={pending || (type === 'text' && !value.trim())}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
