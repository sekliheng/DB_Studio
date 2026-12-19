/** Friendly schedule choices, turned into five-field cron expressions and read back. */
export type Picker =
  | { every: 'minutes'; interval: number }
  | { every: 'hour'; minute: number }
  | { every: 'day'; hour: number; minute: number }
  | { every: 'week'; days: number[]; hour: number; minute: number }
  | { every: 'month'; day: number; hour: number; minute: number }
  | { every: 'custom'; cron: string };

export const MINUTE_STEPS = [1, 2, 5, 10, 15, 20, 30];

export function toCron(p: Picker): string {
  switch (p.every) {
    case 'minutes':
      return p.interval === 1 ? '* * * * *' : `*/${p.interval} * * * *`;
    case 'hour':
      return `${p.minute} * * * *`;
    case 'day':
      return `${p.minute} ${p.hour} * * *`;
    case 'week':
      return `${p.minute} ${p.hour} * * ${[...p.days].sort((a, b) => a - b).join(',') || '*'}`;
    case 'month':
      return `${p.minute} ${p.hour} ${p.day} * *`;
    case 'custom':
      return p.cron.trim();
  }
}

const int = (s: string, min: number, max: number) =>
  /^\d+$/.test(s) && +s >= min && +s <= max ? +s : undefined;

/** The friendly form of an expression, or `custom` when it has none. */
export function fromCron(cron: string): Picker {
  const f = cron.trim().split(/\s+/);
  const custom: Picker = { every: 'custom', cron: cron.trim() };
  if (f.length !== 5) return custom;
  const [mi, h, dom, mon, dow] = f as [string, string, string, string, string];
  if (mon !== '*') return custom;
  if (h === '*' && dom === '*' && dow === '*') {
    if (mi === '*') return { every: 'minutes', interval: 1 };
    const step = /^\*\/(\d+)$/.exec(mi);
    if (step && MINUTE_STEPS.includes(+step[1]!)) return { every: 'minutes', interval: +step[1]! };
    const m = int(mi, 0, 59);
    return m === undefined ? custom : { every: 'hour', minute: m };
  }
  const minute = int(mi, 0, 59);
  const hour = int(h, 0, 23);
  if (minute === undefined || hour === undefined) return custom;
  if (dom === '*' && dow === '*') return { every: 'day', hour, minute };
  if (dom === '*') {
    const days = dow.split(',').map((d) => int(d, 0, 6));
    return days.every((d) => d !== undefined)
      ? { every: 'week', days: days as number[], hour, minute }
      : custom;
  }
  const day = int(dom, 1, 31);
  return dow === '*' && day !== undefined ? { every: 'month', day, hour, minute } : custom;
}
