import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import type { JobPreview } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Checkbox } from '@/components/ui/form';

/** The job's SQL Preview: DDL and the first data statements, warnings and confirmation. */
export function PreviewStep({
  preview,
  error,
  loading,
  confirmed,
  onConfirm,
  note,
}: {
  preview?: JobPreview;
  error: unknown;
  loading: boolean;
  confirmed: boolean;
  onConfirm(v: boolean): void;
  note?: string;
}) {
  const { t } = useTranslation();
  if (loading) return <p className="text-sm text-muted-foreground">{t('common.loading')}</p>;
  if (!preview) return <ErrorBox error={error} />;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {preview.warnings.map((w) => (
        <div
          key={w}
          role="alert"
          className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {w}
        </div>
      ))}
      <pre
        data-testid="sql-preview"
        className="min-h-24 flex-1 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed"
      >
        {preview.statements.length
          ? preview.statements.map((s) => (s.trimEnd().endsWith(';') ? s : `${s};`)).join('\n\n')
          : t('sqlPreview.nothing')}
      </pre>
      {preview.confirm.length > 0 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-2">
          <Checkbox
            label={t(
              preview.confirm.includes('destructive')
                ? 'jobs.confirmDestructive'
                : 'jobs.confirmProduction',
            )}
            checked={confirmed}
            onChange={(e) => onConfirm(e.target.checked)}
          />
        </div>
      )}
    </div>
  );
}
