import { Redis } from 'ioredis';
import { DriverError } from '../common/errors.js';
import { NoSqlSession } from '../common/nosql.js';
import { toTlsOptions } from '../common/tls.js';
import type { ConnectionConfig } from '../types.js';
import { showCommand, type Arg } from './text.js';

export function toRedisError(err: unknown, args?: Arg[]): unknown {
  if (err instanceof DriverError) return err;
  const e = err as { message?: string; code?: string };
  const message = e.message ?? String(err);
  return new DriverError({
    message,
    // Redis puts the code in the first word: WRONGTYPE, NOAUTH, READONLY…
    code: /^([A-Z]{3,}) /.exec(message)?.[1] ?? e.code,
    statement: args && showCommand(args).slice(0, 2000),
    cause: err,
  });
}

/** One connection, bound to one numbered database. */
export class RedisSession extends NoSqlSession {
  readonly engineLabel = 'Redis';
  constructor(
    readonly client: Redis,
    readonly timeoutMs: number,
  ) {
    super();
  }

  /** Run one command; string replies come back as Buffers. */
  async call(...args: Arg[]): Promise<unknown> {
    const [name, ...rest] = args;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.client.callBuffer(String(name), ...rest),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            // The reply would arrive later and block the next command: drop the connection.
            this.client.disconnect();
            reject(
              new DriverError({ message: 'Redis did not answer in time.', code: 'ETIMEDOUT' }),
            );
          }, this.timeoutMs);
        }),
      ]);
    } catch (err) {
      throw toRedisError(err, args);
    } finally {
      clearTimeout(timer);
    }
  }

  async ping(): Promise<void> {
    await this.call('PING');
  }

  async close(): Promise<void> {
    this.client.disconnect();
  }
}

export const dbNumber = (name?: string) => Number(/^db(\d+)$/.exec(name ?? '')?.[1] ?? name) || 0;

export async function openRedisSession(config: ConnectionConfig): Promise<RedisSession> {
  const tls = toTlsOptions(config.ssl, config.options?.servername as string | undefined);
  const client = new Redis({
    host: config.host,
    port: config.port ?? 6379,
    username: config.user || undefined,
    password: config.password || undefined,
    db: dbNumber(config.database),
    connectTimeout: config.connectTimeoutMs || 10_000,
    keepAlive: config.keepAliveIntervalMs || 30_000,
    connectionName: 'dbstudio',
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    // The session pool reconnects.
    retryStrategy: () => null,
    enableOfflineQueue: false,
    ...(tls ? { tls } : {}),
  });
  let last: unknown;
  client.on('error', (err) => (last = err));
  try {
    await client.connect();
    await client.ping();
  } catch (err) {
    client.disconnect();
    throw toRedisError(last ?? err);
  }
  return new RedisSession(client, config.queryTimeoutMs || 60_000);
}
