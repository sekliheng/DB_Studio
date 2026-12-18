import type { SystemJob } from '../queues.js';

export async function processSystemJob(data: SystemJob): Promise<{ ok: true; latencyMs: number }> {
  switch (data.kind) {
    case 'ping':
      return { ok: true, latencyMs: Date.now() - data.at };
  }
}
