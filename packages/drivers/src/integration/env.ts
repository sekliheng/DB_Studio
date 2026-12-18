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
} satisfies Record<string, ConnectionConfig>;
