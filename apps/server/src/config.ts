import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('127.0.0.1'),
  APP_MASTER_KEY: z
    .string()
    .min(1, 'APP_MASTER_KEY is required (32 random bytes, base64). See .env.example')
    .refine(
      (v) => Buffer.from(v, 'base64').length === 32,
      'APP_MASTER_KEY must decode to 32 bytes',
    ),
  APP_DB_URL: z.string().default('pglite://./data/appdb'),
  JOBS_REDIS_URL: z.string().default('redis://127.0.0.1:6380'),
  ALLOW_REGISTRATION: bool.default(true),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
  /** Login/register attempts per IP per minute. */
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  COOKIE_SECURE: bool.default(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /**
   * `desktop`: single local user signed in automatically by the desktop shell; registration and
   * password sign-in are closed.
   */
  APP_MODE: z.enum(['server', 'desktop']).default('server'),
  /** Serve the built web app from this folder (desktop and single-process deployments). */
  STATIC_DIR: z.string().optional(),
  /**
   * Folders SQLite connections may open files in, separated by the OS path delimiter (":" or
   * ";"). Ignored in desktop mode, where any file the user can read is allowed.
   */
  SQLITE_DIRS: z.string().default('./data/sqlite'),
  /** Uploaded import files and finished exports. */
  FILES_DIR: z.string().default('./data/files'),
  /** Hours an uploaded file / a finished export is kept. */
  UPLOAD_TTL_HOURS: z.coerce.number().positive().default(24),
  EXPORT_TTL_HOURS: z.coerce.number().positive().default(168),
  /** How often the scheduler looks for due automations (ms); 0 turns scheduling off. */
  SCHEDULER_TICK_MS: z.coerce.number().int().min(0).default(15_000),
  /** Link to the app in notifications (e.g. https://dbstudio.example.com). */
  PUBLIC_URL: z.string().optional(),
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
