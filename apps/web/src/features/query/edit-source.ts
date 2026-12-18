import type { Dialect, SelectSource } from '@dbstudio/sql-tools';
import type { TableTarget } from '@dbstudio/shared';
import type { SessionTarget } from './runner';

/** Where the edited table lives: MySQL qualifiers are databases, PostgreSQL ones are schemas. */
export function sourceTable(
  source: SelectSource,
  target: SessionTarget,
  dialect: Dialect,
): TableTarget {
  if (dialect === 'mysql' || dialect === 'mariadb')
    return { database: source.qualifier ?? target.database, name: source.name };
  return {
    database: target.database,
    schema: source.qualifier ?? target.schema ?? 'public',
    name: source.name,
  };
}
