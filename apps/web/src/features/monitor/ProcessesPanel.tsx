import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleStop, RefreshCw, Skull } from 'lucide-react';
import type { ProcessInfo } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useProcesses } from './api';
import { ChangeDialog } from './ChangeDialog';

const REFRESH = [0, 2000, 5000, 10000];

/** Sessions on the server, with Kill (end the session) and Stop (cancel its statement). */
export function ProcessesPanel({
  connectionId,
  canKill,
  canCancel,
  canWrite,
  production,
}: {
  connectionId: string;
  canKill: boolean;
  canCancel: boolean;
  canWrite: boolean;
  production: boolean;
}) {
  const { t } = useTranslation();
  const [refresh, setRefresh] = useState(5000);
  const [filter, setFilter] = useState('');
  const [hideIdle, setHideIdle] = useState(false);
  const [killing, setKilling] = useState<{ p: ProcessInfo; queryOnly: boolean }>();
  const procs = useProcesses(connectionId, refresh || false);
  const f = filter.toLowerCase();
  const list = (procs.data ?? []).filter(
    (p) =>
      (!hideIdle || (p.sql && !/^(sleep|idle|inactive)/i.test(p.state ?? ''))) &&
      (!f ||
        [p.id, p.user, p.host, p.database, p.state, p.sql, p.program].some((v) =>
          v?.toLowerCase().includes(f),
        )),
  );
  const cols = ['id', 'user', 'host', 'database', 'state', 'seconds', 'program', 'sql'] as const;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <Input
          aria-label={t('monitor.filter')}
          placeholder={t('monitor.filter')}
          className="h-7 w-56 text-xs"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={hideIdle}
            onChange={(e) => setHideIdle(e.target.checked)}
          />
          {t('monitor.hideIdle')}
        </label>
        <span className="ml-auto text-xs text-muted-foreground">
          {t('monitor.sessions', { count: list.length })}
        </span>
        <Select
          aria-label={t('monitor.autoRefresh')}
          className="h-7 w-32 text-xs"
          value={String(refresh)}
          onChange={(e) => setRefresh(Number(e.target.value))}
        >
          {REFRESH.map((ms) => (
            <option key={ms} value={ms}>
              {ms ? t('monitor.every', { seconds: ms / 1000 }) : t('monitor.manual')}
            </option>
          ))}
        </Select>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('common.refresh')}
          onClick={() => void procs.refetch()}
        >
          <RefreshCw />
        </Button>
      </div>
      <ErrorBox error={procs.error} />
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-xs" aria-label={t('monitor.processes')}>
          <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
            <tr>
              {cols.map((c) => (
                <th key={c} className="whitespace-nowrap px-3 py-1.5 font-normal">
                  {t(`monitor.col.${c}`)}
                </th>
              ))}
              <th className="px-3 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} data-testid="process-row" className="border-t hover:bg-accent/50">
                <td className="px-3 py-1 font-mono tabular-nums">
                  {p.id}
                  {p.self && (
                    <span className="ml-1 rounded bg-primary/15 px-1 text-[10px] text-primary">
                      {t('monitor.self')}
                    </span>
                  )}
                </td>
                <td className="px-3 py-1">{p.user}</td>
                <td className="px-3 py-1">{p.host}</td>
                <td className="px-3 py-1">{p.database}</td>
                <td className="px-3 py-1">{p.state}</td>
                <td className="px-3 py-1 text-right tabular-nums">{p.seconds}</td>
                <td className="max-w-40 truncate px-3 py-1" title={p.program}>
                  {p.program}
                </td>
                <td className="max-w-md truncate px-3 py-1 font-mono" title={p.sql}>
                  {p.sql}
                </td>
                <td className="whitespace-nowrap px-3 py-1 text-right">
                  {canKill && canWrite && !p.self && (
                    <>
                      {canCancel && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t('monitor.cancelQuery', { id: p.id })}
                          title={t('monitor.cancelQueryHint')}
                          onClick={() => setKilling({ p, queryOnly: true })}
                        >
                          <CircleStop />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t('monitor.kill', { id: p.id })}
                        title={t('monitor.killHint')}
                        onClick={() => setKilling({ p, queryOnly: false })}
                      >
                        <Skull />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {killing && (
        <ChangeDialog
          connectionId={connectionId}
          what="kill"
          body={{ id: killing.p.id, queryOnly: killing.queryOnly }}
          title={t(killing.queryOnly ? 'monitor.cancelTitle' : 'monitor.killTitle', {
            id: killing.p.id,
          })}
          production={production}
          onClose={() => setKilling(undefined)}
          onDone={() => {
            setKilling(undefined);
            void procs.refetch();
          }}
        />
      )}
    </div>
  );
}
