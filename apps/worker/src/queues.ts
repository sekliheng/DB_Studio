/**
 * Queue names shared by the server (producer) and the worker (consumer).
 * Phase 6+ adds: import, export, transfer, sync, backup, scheduled jobs.
 */
export const QUEUES = { system: 'system' } as const;

export type SystemJob = { kind: 'ping'; at: number };
