import type { ServerStatus } from '@dbstudio/shared';

export interface Sample {
  t: number;
  connections?: number;
  active?: number;
  /** Per-second rates between this snapshot and the previous one. */
  qps?: number;
  tps?: number;
  inKBps?: number;
  outKBps?: number;
}

const rate = (a?: number, b?: number, secs = 1) =>
  a == null || b == null || b < a ? undefined : Math.round(((b - a) / secs) * 10) / 10;

/** Turn the newest snapshot (and the previous one) into a chart sample. */
export function toSample(prev: ServerStatus | undefined, cur: ServerStatus): Sample {
  const t = Date.parse(cur.at);
  const secs = prev ? Math.max((t - Date.parse(prev.at)) / 1000, 0.001) : 1;
  const kb = (a?: number, b?: number) => {
    const r = rate(a, b, secs);
    return r == null ? undefined : Math.round((r / 1024) * 10) / 10;
  };
  return {
    t,
    connections: cur.connections,
    active: cur.active,
    qps: prev ? rate(prev.queries, cur.queries, secs) : undefined,
    tps: prev ? rate(prev.transactions, cur.transactions, secs) : undefined,
    inKBps: prev ? kb(prev.bytesIn, cur.bytesIn) : undefined,
    outKBps: prev ? kb(prev.bytesOut, cur.bytesOut) : undefined,
  };
}

/** At most this many samples are kept (10 minutes at 2 s). */
export const MAX_SAMPLES = 300;
