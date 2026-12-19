import { isIP } from 'node:net';
import { MongoClient, MongoServerError, type MongoClientOptions } from 'mongodb';
import { DriverError } from '../common/errors.js';
import { NoSqlSession } from '../common/nosql.js';
import { toTlsOptions } from '../common/tls.js';
import type { ConnectionConfig } from '../types.js';

export function toMongoError(err: unknown): unknown {
  if (err instanceof DriverError) return err;
  const e = err as { name?: string; message?: string; code?: number | string; codeName?: string };
  // A dropped socket: the pool reopens the session and retries.
  const lost = /MongoNetwork|MongoTopologyClosed|MongoNotConnected/.test(e.name ?? '');
  return new DriverError({
    message: e.message ?? String(err),
    code: lost
      ? 'ECONNRESET'
      : err instanceof MongoServerError
        ? (e.codeName ?? String(e.code))
        : e.name,
    cause: err,
  });
}

export class MongoSession extends NoSqlSession {
  readonly engineLabel = 'MongoDB';
  constructor(
    readonly client: MongoClient,
    readonly config: ConnectionConfig,
  ) {
    super();
  }

  /** Server-side time limit of one operation. */
  get maxTimeMS(): number {
    return this.config.queryTimeoutMs || 60_000;
  }

  async ping(): Promise<void> {
    await this.client.db('admin').command({ ping: 1 });
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

export async function openMongoSession(config: ConnectionConfig): Promise<MongoSession> {
  const tls = toTlsOptions(config.ssl, config.options?.servername as string | undefined);
  const timeout = config.connectTimeoutMs || 10_000;
  const options: MongoClientOptions = {
    // The host was checked by the network policy; never follow replica set members elsewhere.
    directConnection: true,
    connectTimeoutMS: timeout,
    serverSelectionTimeoutMS: timeout,
    maxPoolSize: 5,
    appName: 'DBStudio',
    ...(config.user
      ? {
          auth: { username: config.user, password: config.password ?? '' },
          authSource: String(config.options?.authSource || 'admin'),
        }
      : {}),
    ...(tls ? { tls: true, ...tls } : {}),
  };
  const host = config.host ?? '127.0.0.1';
  const address = isIP(host) === 6 ? `[${host}]` : host;
  try {
    const client = new MongoClient(`mongodb://${address}:${config.port ?? 27017}/`, options);
    await client.connect();
    return new MongoSession(client, config);
  } catch (err) {
    throw toMongoError(err);
  }
}
