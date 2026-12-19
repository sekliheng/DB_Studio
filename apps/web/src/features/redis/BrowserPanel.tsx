import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { REDIS_TYPES, type RedisKeyInfo, type RedisText, type RedisType } from '@dbstudio/shared';
import { ErrorBox } from '@/components/ErrorBox';
import { Grid, type GridSelection } from '@/components/grid/Grid';
import { selectionBounds } from '@/components/grid/selection';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useCanWrite, useChange } from '@/features/nosql/useChange';
import { useWorkspace } from '@/stores/workspace';
import type { RedisTabState } from './actions';
import { redisKey, useKeys } from './api';
import { EntryDialog } from './EntryDialog';
import { entryForm } from './entries';
import { KeyPanel } from './KeyPanel';
import { formatTtl, keyOf, show, toPattern } from './text';

/** Keys found by pattern (SCAN, a page at a time) and the selected key. */
export function BrowserPanel({ tabId, state }: { tabId: string; state: RedisTabState }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { connectionId, database } = state;
  const canWrite = useCanWrite(connectionId);
  const change = useChange(connectionId, 'redis');
  const [text, setText] = useState(state.match ?? '');
  const [match, setMatch] = useState(toPattern(state.match ?? ''));
  const [type, setType] = useState<RedisType | ''>('');
  const [sel, setSel] = useState<GridSelection | null>(null);
  const [current, setCurrent] = useState<RedisText>();
  const [creating, setCreating] = useState(false);
  const scan = useKeys(connectionId, database, match, type || undefined);
  const keys = useMemo(() => {
    // SCAN may report a key twice.
    const all = new Map<string, RedisKeyInfo>();
    for (const p of scan.data?.pages ?? []) for (const k of p.keys) all.set(keyOf(k.key), k);
    return [...all.values()];
  }, [scan.data]);
  const refresh = () =>
    void qc.resetQueries({ queryKey: [...redisKey(connectionId, database), 'scan'] });
  const search = (e: React.FormEvent) => {
    e.preventDefault();
    useWorkspace.getState().updateTab(tabId, { state: { match: text } });
    setSel(null);
    if (toPattern(text) === match) refresh();
    else setMatch(toPattern(text));
  };
  const b = sel ? selectionBounds(sel) : undefined;
  const selected = b ? keys.slice(b.r0, b.r1 + 1) : [];
  const remove = () =>
    change.tryStart(
      t('redis.deleteCount', { count: selected.length }),
      { database, change: { kind: 'delete', keys: selected.map((k) => k.key) } },
      () => {
        if (current && selected.some((k) => keyOf(k.key) === keyOf(current))) setCurrent(undefined);
        setSel(null);
        refresh();
      },
    );

  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-2/5 min-w-72 max-w-lg shrink-0 flex-col border-r">
        <form onSubmit={search} className="flex gap-1 border-b p-2">
          <Input
            aria-label={t('redis.pattern')}
            placeholder={t('redis.patternPlaceholder')}
            className="h-7 font-mono text-xs"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Select
            aria-label={t('redis.type')}
            className="h-7 w-24 text-xs"
            value={type}
            onChange={(e) => setType(e.target.value as RedisType | '')}
          >
            <option value="">{t('redis.allTypes')}</option>
            {REDIS_TYPES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
          <Button type="submit" size="icon" variant="outline" aria-label={t('redis.search')}>
            <Search />
          </Button>
        </form>
        <div className="flex items-center border-b px-1 py-0.5">
          {canWrite && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setCreating(true)}>
                <Plus /> {t('redis.newKey')}
              </Button>
              <Button size="sm" variant="ghost" disabled={!selected.length} onClick={remove}>
                <Trash2 /> {t('common.delete')}
              </Button>
            </>
          )}
          <span className="ml-auto pr-1 text-xs text-muted-foreground" data-testid="redis-count">
            {t('redis.keyCount', { count: keys.length, more: scan.hasNextPage ? '+' : '' })}
          </span>
          <Button size="icon-sm" variant="ghost" aria-label={t('common.refresh')} onClick={refresh}>
            <RefreshCw className={scan.isFetching ? 'animate-spin' : ''} />
          </Button>
        </div>
        <ErrorBox error={scan.error} className="m-2" />
        <div className="min-h-0 flex-1">
          {scan.data && !keys.length ? (
            <p className="p-3 text-xs text-muted-foreground">
              {t(scan.hasNextPage ? 'redis.noneYet' : 'redis.none')}
            </p>
          ) : (
            <Grid
              aria-label={t('redis.keys')}
              columns={[
                { name: t('redis.key'), dataType: '' },
                { name: t('redis.type'), dataType: '' },
                { name: t('redis.ttl'), dataType: '' },
              ]}
              widths={{ [t('redis.key')]: 220, [t('redis.type')]: 60, [t('redis.ttl')]: 70 }}
              rowCount={keys.length}
              getRow={(i) => {
                const k = keys[i];
                return k && [show(k.key), k.type, k.ttl >= 0 ? formatTtl(k.ttl) : ''];
              }}
              selection={sel}
              onSelectionChange={(s) => {
                setSel(s);
                const k = s && keys[s.focus.row];
                if (k) setCurrent(k.key);
              }}
            />
          )}
        </div>
        {scan.hasNextPage && (
          <Button
            variant="ghost"
            size="sm"
            className="border-t"
            disabled={scan.isFetchingNextPage}
            onClick={() => void scan.fetchNextPage()}
          >
            {t('redis.loadMore')}
          </Button>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {current ? (
          <KeyPanel
            key={keyOf(current)}
            connectionId={connectionId}
            database={database}
            keyName={current}
            onChanged={refresh}
            onSelect={setCurrent}
          />
        ) : (
          <p className="p-4 text-sm text-muted-foreground">{t('redis.pickKey')}</p>
        )}
      </div>
      {creating && (
        <EntryDialog
          title={t('redis.newKey')}
          fields={(v) => [
            { name: 'key', label: t('redis.key') },
            {
              name: 'type',
              label: t('redis.type'),
              value: 'string',
              options: REDIS_TYPES.map((x) => ({ value: x, label: x })),
            },
            ...entryForm(t, v.type ?? 'string', '').fields,
          ]}
          onClose={() => setCreating(false)}
          onSubmit={(v) =>
            change.start(
              t('redis.newKey'),
              { database, change: entryForm(t, v.type!, v.key!).change(v) },
              () => {
                setCreating(false);
                setCurrent(v.key);
                refresh();
                void qc.invalidateQueries({
                  queryKey: [...redisKey(connectionId, database), 'value'],
                });
              },
            )
          }
        />
      )}
      {change.dialog}
    </div>
  );
}
