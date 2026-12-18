import { useTranslation } from 'react-i18next';

const NEXT = [
  'Phase 1 — Connections, MySQL & PostgreSQL drivers, navigator tree, DDL viewer',
  'Phase 2 — SQL editor with streaming results, autocomplete, explain',
  'Phase 3 — Data viewer & editor with pending changes and SQL preview',
];

export function WelcomeTab() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-2xl p-10">
      <h1 className="text-xl font-semibold">{t('workspace.welcomeTitle')}</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {t('workspace.welcomeBody')}
      </p>
      <h2 className="mt-8 text-sm font-semibold">{t('workspace.nextSteps')}</h2>
      <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
        {NEXT.map((n) => (
          <li key={n} className="flex gap-2">
            <span className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
            {n}
          </li>
        ))}
      </ul>
    </div>
  );
}
