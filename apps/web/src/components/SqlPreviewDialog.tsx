import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ErrorBox } from './ErrorBox';
import { ProductionBar } from './ProductionMarker';
import { showProductionStripes } from '@/lib/production';
import { brand } from '@/lib/brand';

export interface SqlPreviewDialogProps {
  title: string;
  description?: ReactNode;
  statements: string[];
  /** Commands that do not end with a semicolon (Redis). */
  plain?: boolean;
  /** Warnings shown above the SQL (production connection, destructive statements, …). */
  warnings?: string[];
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  error?: unknown;
  /** The target is a production connection: TreeDB shows its striped band on top. */
  production?: boolean;
  /** Read-only preview: only a Close button. */
  previewOnly?: boolean;
  onConfirm?(): void;
  onClose(): void;
}

/** "SQL Preview" step shown before any database-changing action, and for confirmations. */
export function SqlPreviewDialog(p: SqlPreviewDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent title={p.title} description={p.description} className="max-w-3xl">
        <DialogBody className="space-y-3">
          {p.production && showProductionStripes && <ProductionBar className="-mx-1 rounded-sm" />}
          {p.warnings?.map((w) => (
            <div
              key={w}
              role="alert"
              className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {w}
            </div>
          ))}
          <pre
            data-testid="sql-preview"
            className="max-h-[50vh] overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed"
          >
            {p.statements.length
              ? p.plain
                ? p.statements.join('\n')
                : p.statements.map((s) => (s.trimEnd().endsWith(';') ? s : `${s};`)).join('\n\n')
              : t('sqlPreview.nothing')}
          </pre>
          <ErrorBox error={p.error} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={p.onClose}>
            {p.previewOnly ? t('common.close') : t('common.cancel')}
          </Button>
          {!p.previewOnly && (
            <Button
              variant={p.destructive ? 'destructive' : 'default'}
              onClick={p.onConfirm}
              disabled={p.pending || !p.statements.length}
              autoFocus
            >
              {p.destructive && brand.id === 'treedb' && <AlertTriangle />}
              {p.confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
