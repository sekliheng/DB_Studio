import { Socket } from 'node:net';
import type { ConnectionConfig } from '../types.js';

/** Test DB settings; defaults match docker/docker-compose.yml. */
export const TEST_DBS = {
  mysql: {
    engine: 'mysql',
    host: process.env.IT_MYSQL_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_MYSQL_PORT ?? 13306),
    user: 'dbstudio',
    password: 'dbstudio_pw',
    database: 'shop',
  },
  mariadb: {
    engine: 'mariadb',
    host: process.env.IT_MARIADB_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_MARIADB_PORT ?? 13307),
    user: 'dbstudio',
    password: 'dbstudio_pw',
    database: 'shop',
  },
  postgres: {
    engine: 'postgres',
    host: process.env.IT_PG_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_PG_PORT ?? 15432),
    user: 'dbstudio',
    password: 'dbstudio_pw',
    database: 'dbstudio',
  },
  mssql: {
    engine: 'mssql',
    host: process.env.IT_MSSQL_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_MSSQL_PORT ?? 11433),
    user: 'dbstudio',
    password: 'Dbstudio_pw1!',
    database: 'shop',
  },
  oracle: {
    engine: 'oracle',
    host: process.env.IT_ORACLE_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_ORACLE_PORT ?? 11521),
    user: 'shop',
    password: 'shop_pw',
    database: 'FREEPDB1',
  },
  mongodb: {
    engine: 'mongodb',
    host: process.env.IT_MONGO_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_MONGO_PORT ?? 27018),
    user: 'dbstudio',
    password: 'dbstudio_pw',
    database: 'shop',
  },
  redis: {
    engine: 'redis',
    host: process.env.IT_REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.IT_REDIS_PORT ?? 16379),
  },
} satisfies Record<string, ConnectionConfig>;

/**
 * SQL Server and Oracle are opt-in containers (`pnpm db:up:all`). Their suites run when the port
 * answers and are skipped otherwise; IT_REQUIRE_HEAVY=1 turns a missing container into a failure.
 */
export async function heavyAvailable(c: { host: string; port: number }): Promise<boolean> {
  if (process.env.IT_REQUIRE_HEAVY === '1') return true;
  return new Promise((resolve) => {
    const sock = new Socket();
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(1000, () => done(false));
    sock.once('error', () => done(false));
    sock.connect(c.port, c.host, () => done(true));
  });
}
