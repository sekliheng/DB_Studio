import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, Save } from 'lucide-react';
import { isCommand } from '@/lib/shortcuts';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';

/** Common frame of every designer: header with Save / Preview SQL, ⌘S to save. */
export function DesignerShell({
  title,
  subtitle,
  dirty,
  canSave,
  onSave,
  onPreview,
  loading,
  error,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  dirty: boolean;
  canSave: boolean;
  onSave(): void;
  onPreview?(): void;
  loading?: boolean;
  error?: unknown;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isCommand(e, 'save')) {
        e.preventDefault();
        if (canSave) onSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSave, onSave]);

  return (
    <div className="flex h-full flex-col" data-testid="designer">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">
            {title}
            {dirty && (
              <span className="ml-1 text-primary" aria-label={t('designer.unsaved')}>
                •
              </span>
            )}
          </h2>
          {subtitle && <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>}
        </div>
        {actions}
        {onPreview && (
          <Button size="sm" variant="ghost" onClick={onPreview} disabled={!canSave}>
            <Eye /> {t('designer.previewSql')}
          </Button>
        )}
        <Button size="sm" onClick={onSave} disabled={!canSave}>
          <Save /> {t('common.save')}
        </Button>
      </div>
      {error ? (
        <div className="p-4">
          <ErrorBox error={error} />
        </div>
      ) : loading ? (
        <p className="p-4 text-sm text-muted-foreground">{t('common.loading')}</p>
      ) : (
        children
      )}
    </div>
  );
}

/** A labelled field in designer forms. */
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="grid grid-cols-[10rem_1fr] items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0">
        {children}
        {hint && <span className="mt-0.5 block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

export const formInput =
  'h-7 w-full rounded-md border bg-background px-2 text-xs outline-none focus:border-ring disabled:opacity-60';
