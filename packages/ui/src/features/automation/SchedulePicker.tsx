import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/form';
import { ErrorBox } from '@/components/ErrorBox';
import { useCronPreview } from './api';
import { fromCron, MINUTE_STEPS, toCron, type Picker } from './cron';

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const pad = (n: number) => String(n).padStart(2, '0');

function TimeInput({
  hour,
  minute,
  onChange,
}: {
  hour: number;
  minute: number;
  onChange(h: number, m: number): void;
}) {
  const { t } = useTranslation();
  return (
    <Input
      type="time"
      aria-label={t('automation.schedule.time')}
      className="h-8 w-28"
      value={`${pad(hour)}:${pad(minute)}`}
      onChange={(e) => {
        const [h, m] = e.target.value.split(':').map(Number);
        if (Number.isFinite(h) && Number.isFinite(m)) onChange(h!, m!);
      }}
    />
  );
}

/** "Every day at 02:30"-style choices, or a raw cron expression, with the next run times. */
export function SchedulePicker({
  cron,
  timezone,
  onChange,
}: {
  cron: string;
  timezone?: string;
  onChange(cron: string, timezone?: string): void;
}) {
  const { t } = useTranslation();
  const p = fromCron(cron);
  const set = (next: Picker) => onChange(toCron(next), timezone);
  const preview = useCronPreview(cron, timezone, true);
  const at = 'hour' in p ? { hour: p.hour, minute: p.minute } : { hour: 2, minute: 0 };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Select
          aria-label={t('automation.schedule.every')}
          className="h-8 w-44"
          value={p.every}
          onChange={(e) => {
            const every = e.target.value as Picker['every'];
            const defaults: Record<Picker['every'], Picker> = {
              minutes: { every: 'minutes', interval: 15 },
              hour: { every: 'hour', minute: 0 },
              day: { every: 'day', ...at },
              week: { every: 'week', days: [1], ...at },
              month: { every: 'month', day: 1, ...at },
              custom: { every: 'custom', cron },
            };
            set(defaults[every]);
          }}
        >
          {(['minutes', 'hour', 'day', 'week', 'month', 'custom'] as const).map((k) => (
            <option key={k} value={k}>
              {t(`automation.schedule.${k}`)}
            </option>
          ))}
        </Select>
        {p.every === 'minutes' && (
          <Select
            aria-label={t('automation.schedule.interval')}
            className="h-8 w-32"
            value={String(p.interval)}
            onChange={(e) => set({ every: 'minutes', interval: Number(e.target.value) })}
          >
            {MINUTE_STEPS.map((n) => (
              <option key={n} value={n}>
                {t('automation.schedule.minutesN', { count: n })}
              </option>
            ))}
          </Select>
        )}
        {p.every === 'hour' && (
          <label className="flex items-center gap-1">
            {t('automation.schedule.atMinute')}
            <Input
              type="number"
              min={0}
              max={59}
              aria-label={t('automation.schedule.minute')}
              className="h-8 w-20"
              value={p.minute}
              onChange={(e) =>
                set({
                  every: 'hour',
                  minute: Math.min(59, Math.max(0, Number(e.target.value) || 0)),
                })
              }
            />
          </label>
        )}
        {p.every === 'week' && (
          <div className="flex gap-1" role="group" aria-label={t('automation.schedule.days')}>
            {DAYS.map((d) => (
              <label key={d} className="flex items-center gap-0.5 text-xs">
                <input
                  type="checkbox"
                  checked={p.days.includes(d)}
                  onChange={(e) =>
                    set({
                      ...p,
                      days: e.target.checked ? [...p.days, d] : p.days.filter((x) => x !== d),
                    })
                  }
                />
                {t(`automation.schedule.day${d}`)}
              </label>
            ))}
          </div>
        )}
        {p.every === 'month' && (
          <label className="flex items-center gap-1">
            {t('automation.schedule.onDay')}
            <Input
              type="number"
              min={1}
              max={31}
              aria-label={t('automation.schedule.dayOfMonth')}
              className="h-8 w-20"
              value={p.day}
              onChange={(e) =>
                set({ ...p, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })
              }
            />
          </label>
        )}
        {(p.every === 'day' || p.every === 'week' || p.every === 'month') && (
          <label className="flex items-center gap-1">
            {t('automation.schedule.at')}
            <TimeInput
              hour={p.hour}
              minute={p.minute}
              onChange={(hour, minute) => set({ ...p, hour, minute })}
            />
          </label>
        )}
        {p.every === 'custom' && (
          <Input
            aria-label={t('automation.schedule.cron')}
            className="h-8 w-56 font-mono"
            placeholder="0 2 * * 1-5"
            value={cron}
            onChange={(e) => onChange(e.target.value, timezone)}
          />
        )}
        <Input
          aria-label={t('automation.schedule.timezone')}
          title={t('automation.schedule.timezone')}
          className="h-8 w-48"
          value={timezone ?? ''}
          placeholder={t('automation.schedule.serverTime')}
          onChange={(e) => onChange(cron, e.target.value.trim() || undefined)}
        />
      </div>
      <p className="font-mono text-[11px] text-muted-foreground">cron: {cron}</p>
      <ErrorBox error={preview.error} />
      {preview.data && (
        <div className="text-xs text-muted-foreground" data-testid="next-runs">
          {t('automation.schedule.nextRuns')}{' '}
          {preview.data.map((r) => new Date(r).toLocaleString()).join(' · ')}
        </div>
      )}
    </div>
  );
}
