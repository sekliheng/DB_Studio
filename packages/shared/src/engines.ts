import { z } from 'zod';

export const ENGINES = [
  'mysql',
  'mariadb',
  'postgres',
  'mssql',
  'oracle',
  'sqlite',
  'mongodb',
  'redis',
] as const;
export const engineSchema = z.enum(ENGINES);
export type Engine = z.infer<typeof engineSchema>;

export const ENGINE_LABELS: Record<Engine, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  mssql: 'SQL Server',
  oracle: 'Oracle',
  sqlite: 'SQLite',
  mongodb: 'MongoDB',
  redis: 'Redis',
};

export const ENGINE_DEFAULT_PORTS: Record<Engine, number | null> = {
  mysql: 3306,
  mariadb: 3306,
  postgres: 5432,
  mssql: 1433,
  oracle: 1521,
  sqlite: null,
  mongodb: 27017,
  redis: 6379,
};
