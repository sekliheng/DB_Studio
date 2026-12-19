import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import type { AuditEntry } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useConnections } from '@/features/connections/api';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const PAGE = 100;
const STATUSES = ['ok', 'error', 'cancelled'] as const;

/** Statements run on audited connections, newest first. */
export function AuditTab() {
  const { t } = useTranslation();
  const conns = useConnections();
  const audited = conns.data?.connections.filter((c) => c.auditEnabled && c.access === 'owner');
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState({ connectionId: '', status: '', search: '' });
  const [open, setOpen] = useState<string>();
  const log = useInfiniteQuery({
    queryKey: ['audit', filter],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const q = new URLSearchParams({ limit: String(PAGE) });
      for (const [k, v] of Object.entries({ ...filter, before: pageParam })) if (v) q.set(k, v);
      return (await api<{ entries: AuditEntry[] }>('GET', `/audit?${q}`)).entries;
    },
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)!.createdAt : undefined),
  });
  const rows = log.data?.pages.flat() ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <h2 className="mr-auto text-sm font-semibold">{t('audit.title')}</h2>
        <Select
          aria-label={t('audit.connection')}
          className="h-7 w-44 text-xs"
          value={filter.connectionId}
          onChange={(e) => setFilter({ ...filter, connectionId: e.target.value })}
        >
          <option value="">{t('audit.allConnections')}</option>
          {audited?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t('audit.status')}
          className="h-7 w-32 text-xs"
          value={filter.status}
          onChange={(e) => setFilter({ ...filter, status: e.target.value })}
        >
          <option value="">{t('audit.anyStatus')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`audit.statuses.${s}`)}
            </option>
          ))}
        </Select>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFilter({ ...filter, search: typed });
          }}
        >
          <Input
            type="search"
            className="h-7 w-56 text-xs"
            aria-label={t('audit.search')}
            placeholder={t('audit.search')}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </form>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('common.refresh')}
          onClick={() => void log.refetch()}
        >
          <RefreshCw />
        </Button>
      </div>
      <ErrorBox error={log.error} className="m-3" />
      <div className="min-h-0 flex-1 overflow-auto">
        {log.data && !rows.length ? (
          <p className="max-w-prose p-4 text-sm text-muted-foreground">{t('audit.none')}</p>
        ) : (
          <table className="w-full table-fixed text-xs" aria-label={t('audit.title')}>
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
              <tr>
                <th className="w-44 px-3 py-1.5 font-normal">{t('audit.time')}</th>
                <th className="w-28 px-3 py-1.5 font-normal">{t('audit.user')}</th>
                <th className="w-32 px-3 py-1.5 font-normal">{t('audit.connection')}</th>
                <th className="px-3 py-1.5 font-normal">{t('audit.statement')}</th>
                <th className="w-20 px-3 py-1.5 text-right font-normal">{t('audit.rows')}</th>
                <th className="w-24 px-3 py-1.5 text-right font-normal">{t('audit.duration')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const expanded = open === r.id;
                return (
                  <tr key={r.id} className="border-t align-top hover:bg-accent/50">
                    <td className="px-3 py-1">{new Date(r.createdAt).toLocaleString()}</td>
                    <td className="truncate px-3 py-1" title={r.user.email}>
                      {r.user.displayName}
                    </td>
                    <td className="truncate px-3 py-1">
                      {[r.connectionName, r.database].filter(Boolean).join(' / ')}
                    </td>
                    <td className="px-3 py-1">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setOpen(expanded ? undefined : r.id)}
                        className={cn(
                          'w-full text-left font-mono',
                          expanded ? 'whitespace-pre-wrap break-words' : 'truncate',
                        )}
                      >
                        {r.sql}
                      </button>
                      {r.status !== 'ok' && (
                        <div className="text-destructive">
                          {t(`audit.statuses.${r.status}`)}
                          {r.error && `: ${r.error}`}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums">{r.rowCount ?? ''}</td>
                    <td className="px-3 py-1 text-right tabular-nums">
                      {t('audit.ms', { ms: r.durationMs })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {log.hasNextPage && (
          <div className="p-3 text-center">
            <Button
              size="sm"
              variant="outline"
              disabled={log.isFetchingNextPage}
              onClick={() => void log.fetchNextPage()}
            >
              {t('audit.more')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
