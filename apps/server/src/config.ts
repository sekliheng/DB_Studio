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
