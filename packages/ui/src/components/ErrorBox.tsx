import { useTranslation } from 'react-i18next';
import { ApiRequestError } from '@/lib/api';

/** Readable error: message, DB error code and the failing statement when there is one. */
export function ErrorBox({ error, className }: { error: unknown; className?: string }) {
  const { t } = useTranslation();
  if (!error) return null;
  const api = error instanceof ApiRequestError ? error : null;
  const db = api?.body.dbError;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div
      role="alert"
      className={`rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive ${className ?? ''}`}
    >
      <div className="whitespace-pre-wrap break-words">{message}</div>
      {db?.code && (
        <div className="mt-1 text-xs opacity-80">
          {t('errors.code')}: {db.code}
        </div>
      )}
      {db?.statement && (
        <pre className="mt-1.5 max-h-32 overflow-auto rounded bg-background/60 p-1.5 font-mono text-[11px] text-foreground">
          {db.statement}
        </pre>
      )}
    </div>
  );
}
