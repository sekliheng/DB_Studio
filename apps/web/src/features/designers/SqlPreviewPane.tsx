import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import type { DesignAction } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { runDesign } from './api';

/** The designer's "SQL Preview" tab: the statements Save would run, refreshed as you edit. */
export function SqlPreviewPane({
  connectionId,
  database,
  action,
  problems,
}: {
  connectionId: string;
  database?: string;
  action: DesignAction | null;
  problems: string[];
}) {
  const { t } = useTranslation();
  const [debounced, setDebounced] = useState(action);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(action), 250);
    return () => clearTimeout(id);
  }, [action]);
  const q = useQuery({
    queryKey: ['design-preview', connectionId, database, debounced],
    enabled: Boolean(debounced) && !problems.length,
    retry: false,
    queryFn: () => runDesign(connectionId, { action: debounced!, database }),
  });
  return (
    <div className="h-full space-y-2 overflow-auto p-3">
      {problems.map((p) => (
        <p
          key={p}
          role="alert"
          className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <AlertTriangle className="size-3.5" /> {t(`designer.problems.${p}`)}
        </p>
      ))}
      {q.data?.warnings.map((w) => (
        <p key={w} className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-3.5" /> {t(`designer.warnings.${w}`, { defaultValue: w })}
        </p>
      ))}
      <ErrorBox error={q.error} />
      <pre
        data-testid="designer-sql"
        className="rounded-md border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed"
      >
        {!action
          ? t('designer.noChanges')
          : q.data
            ? q.data.statements.length
              ? q.data.statements.map((s) => (s.trimEnd().endsWith(';') ? s : `${s};`)).join('\n\n')
              : t('designer.noChanges')
            : problems.length
              ? ''
              : t('common.loading')}
      </pre>
    </div>
  );
}
