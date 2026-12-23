import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play } from 'lucide-react';
import type { ServerStatus } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { EChart } from '@/components/EChart';
import { ErrorBox } from '@/components/ErrorBox';
import { Select } from '@/components/ui/form';
import { fetchStatus } from './api';
import { MAX_SAMPLES, toSample, type Sample } from './status';

const INTERVALS = [2000, 5000, 10000];

function lineOption(samples: Sample[], series: { key: keyof Sample; name: string }[]) {
  return {
    animation: false,
    grid: { left: 48, right: 16, top: 32, bottom: 28 },
    tooltip: { trigger: 'axis' },
    legend: { top: 0, textStyle: { fontSize: 11 } },
    xAxis: { type: 'time', splitNumber: 3, axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', minInterval: 1 },
    series: series.map((s) => ({
      name: s.name,
      type: 'line',
      showSymbol: false,
      data: samples.map((x) => [x.t, x[s.key] ?? null]),
    })),
  };
}

/** Live charts of connections and query/transaction rates, plus every counter. */
export function StatusPanel({ connectionId }: { connectionId: string }) {
  const { t } = useTranslation();
  const [interval, setIntervalMs] = useState(2000);
  const [paused, setPaused] = useState(false);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [last, setLast] = useState<ServerStatus>();
  const [error, setError] = useState<unknown>();

  useEffect(() => {
    if (paused) return;
    let prev: ServerStatus | undefined;
    let cancelled = false;
    const tick = async () => {
      try {
        const cur = await fetchStatus(connectionId);
        if (cancelled) return;
        const sample = toSample(prev, cur);
        prev = cur;
        setLast(cur);
        setError(undefined);
        setSamples((s) => [...s.slice(-(MAX_SAMPLES - 1)), sample]);
      } catch (err) {
        if (!cancelled) setError(err);
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), interval);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [connectionId, interval, paused]);

  const sessions = useMemo(
    () =>
      lineOption(samples, [
        { key: 'connections', name: t('monitor.chart.connections') },
        { key: 'active', name: t('monitor.chart.active') },
      ]),
    [samples, t],
  );
  const rates = useMemo(
    () =>
      lineOption(samples, [
        { key: 'qps', name: t('monitor.chart.qps') },
        { key: 'tps', name: t('monitor.chart.tps') },
      ]),
    [samples, t],
  );
  const traffic = useMemo(
    () =>
      lineOption(samples, [
        { key: 'inKBps', name: t('monitor.chart.in') },
        { key: 'outKBps', name: t('monitor.chart.out') },
      ]),
    [samples, t],
  );
  const hasTraffic = last?.bytesIn != null || last?.bytesOut != null;
  const latest = samples.at(-1);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? t('monitor.resume') : t('monitor.pause')}
        >
          {paused ? <Play /> : <Pause />}
          {paused ? t('monitor.resume') : t('monitor.pause')}
        </Button>
        <Select
          aria-label={t('monitor.interval')}
          className="h-7 w-32 text-xs"
          value={String(interval)}
          onChange={(e) => setIntervalMs(Number(e.target.value))}
        >
          {INTERVALS.map((ms) => (
            <option key={ms} value={ms}>
              {t('monitor.every', { seconds: ms / 1000 })}
            </option>
          ))}
        </Select>
        <dl className="ml-4 flex gap-4 text-xs">
          {(
            [
              ['connections', latest?.connections],
              ['active', latest?.active],
              ['qps', latest?.qps],
              ['tps', latest?.tps],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex gap-1">
              <dt className="text-muted-foreground">{t(`monitor.chart.${k}`)}</dt>
              <dd data-testid={`stat-${k}`} className="font-medium tabular-nums">
                {v ?? '—'}
              </dd>
            </div>
          ))}
          {last?.uptimeSeconds != null && (
            <div className="flex gap-1">
              <dt className="text-muted-foreground">{t('monitor.uptime')}</dt>
              <dd className="tabular-nums">{formatUptime(last.uptimeSeconds)}</dd>
            </div>
          )}
        </dl>
      </div>
      <ErrorBox error={error} />
      <div className="min-h-0 flex-1 overflow-auto p-3">
        <div className="grid gap-3 lg:grid-cols-2">
          <EChart
            option={sessions}
            className="h-56 rounded-md border"
            label={t('monitor.chart.sessionsTitle')}
          />
          <EChart
            option={rates}
            className="h-56 rounded-md border"
            label={t('monitor.chart.ratesTitle')}
          />
          {hasTraffic && (
            <EChart
              option={traffic}
              className="h-56 rounded-md border"
              label={t('monitor.chart.trafficTitle')}
            />
          )}
        </div>
        {last && (
          <table className="mt-3 w-full max-w-3xl text-xs" aria-label={t('monitor.counters')}>
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="px-2 py-1 font-normal">{t('monitor.col.name')}</th>
                <th className="px-2 py-1 text-right font-normal">{t('monitor.col.value')}</th>
              </tr>
            </thead>
            <tbody>
              {last.counters.map((c) => (
                <tr key={c.name} className="border-t">
                  <td className="px-2 py-0.5 font-mono">{c.name}</td>
                  <td className="px-2 py-0.5 text-right font-mono tabular-nums">{c.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function formatUptime(s: number): string {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
