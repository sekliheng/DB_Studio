import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { sanitizeReleaseNotes } from './sanitize';

/** Release notes from GitHub, sanitized, in a scrollable box. */
export function ReleaseNotes({ html }: { html?: string }) {
  const { t } = useTranslation();
  const clean = useMemo(() => (html ? sanitizeReleaseNotes(html) : ''), [html]);
  if (!clean.trim()) return <p className="text-xs text-muted-foreground">{t('updates.noNotes')}</p>;
  return (
    <div
      className="release-notes max-h-72 overflow-auto rounded border bg-panel p-3 text-sm"
      aria-label={t('updates.notes')}
      role="region"
      // Sanitized above: text structure and https links only.
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
