import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { useObjects } from '@/features/connections/api';
import type { EndpointInit } from './store';

/** Checkbox list of the tables in a database / schema, with a filter and select all / none. */
export function TableChecklist({
  endpoint,
  selected,
  onChange,
  views,
}: {
  endpoint: EndpointInit;
  selected: string[];
  onChange(names: string[]): void;
  /** Also offer views (exports). */
  views?: boolean;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const path = { database: endpoint.database, schema: endpoint.schema };
  const enabled = Boolean(endpoint.connectionId);
  const tables = useObjects(endpoint.connectionId ?? '', path, 'table', enabled);
  const viewList = useObjects(endpoint.connectionId ?? '', path, 'view', enabled && Boolean(views));
  const names = useMemo(
    () => [...(tables.data ?? []), ...(views ? (viewList.data ?? []) : [])].map((o) => o.name),
    [tables.data, viewList.data, views],
  );
  const shown = names.filter((n) => n.toLowerCase().includes(filter.trim().toLowerCase()));
  const chosen = new Set(selected);
  const toggle = (n: string) =>
    onChange(chosen.has(n) ? selected.filter((x) => x !== n) : [...selected, n]);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t('jobs.filterTables')}
          aria-label={t('jobs.filterTables')}
          className="h-7 max-w-64 text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          onClick={() => onChange([...new Set([...selected, ...shown])])}
        >
          {t('jobs.selectAll')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onChange(selected.filter((n) => !shown.includes(n)))}
        >
          {t('jobs.selectNone')}
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          {t('jobs.selectedCount', { count: selected.length })}
        </span>
      </div>
      <ErrorBox error={tables.error} />
      <ul
        className="min-h-0 flex-1 overflow-auto rounded-md border p-1"
        aria-label={t('jobs.tables')}
      >
        {tables.isLoading && (
          <li className="p-2 text-xs text-muted-foreground">{t('common.loading')}</li>
        )}
        {shown.map((n) => (
          <li key={n}>
            <label className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent">
              <input
                type="checkbox"
                className="size-3.5 accent-[var(--primary)]"
                checked={chosen.has(n)}
                onChange={() => toggle(n)}
                aria-label={n}
              />
              <span className="truncate font-mono text-xs">{n}</span>
            </label>
          </li>
        ))}
        {!tables.isLoading && !shown.length && (
          <li className="p-2 text-xs text-muted-foreground">{t('navigator.noObjects')}</li>
        )}
      </ul>
    </div>
  );
}
