import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { QUEUES, type SystemJob } from './queues.js';
import { processSystemJob } from './processors/system.js';

const env = z
  .object({ JOBS_REDIS_URL: z.string().default('redis://127.0.0.1:6380') })
  .parse(process.env);

const connection = new Redis(env.JOBS_REDIS_URL, { maxRetriesPerRequest: null });

const system = new Worker<SystemJob>(QUEUES.system, (job) => processSystemJob(job.data), {
  connection,
  concurrency: 4,
});
system.on('failed', (job, err) => console.error(`[worker] job ${job?.id} failed: ${err.message}`));
system.on('ready', () => console.warn(`[worker] listening on queue "${QUEUES.system}"`));

const shutdown = async () => {
  await system.close();
  await connection.quit();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
