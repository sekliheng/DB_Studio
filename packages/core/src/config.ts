import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_MASTER_KEY: z
    .string()
    .min(1, 'APP_MASTER_KEY is required (32 random bytes, base64; the desktop shell passes it)')
    .refine(
      (v) => Buffer.from(v, 'base64').length === 32,
      'APP_MASTER_KEY must decode to 32 bytes',
    ),
  /** Embedded app DB: `pglite://<folder>`, or `pglite://memory` in tests. */
  APP_DB_URL: z.string().default('pglite://memory'),
  /** Lifetime of the session the desktop shell signs in with. */
  SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Serve the built renderer from this folder. */
  STATIC_DIR: z.string().optional(),
  /** Uploaded import files and finished exports. */
  FILES_DIR: z.string().default('./data/files'),
  /** Hours an uploaded file / a finished export is kept. */
  UPLOAD_TTL_HOURS: z.coerce.number().positive().default(24),
  EXPORT_TTL_HOURS: z.coerce.number().positive().default(168),
  /** How often the scheduler looks for due automations (ms); 0 turns scheduling off. */
  SCHEDULER_TICK_MS: z.coerce.number().int().min(0).default(15_000),
  /** Jobs that run at the same time (others wait in the queue). */
  JOB_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  /** Drizzle migrations folder; defaults to the one next to the server package. */
  APP_MIGRATIONS_DIR: z.string().optional(),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid server configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
