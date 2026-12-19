export type * from './types.js';
export * from './registry.js';
export { DriverError, NotSupportedError, isConnectionLost } from './common/errors.js';
export { toCell } from './common/values.js';
export { buildDesign } from './common/design.js';
export { createMysqlDriver } from './mysql/index.js';
export { createPostgresDriver } from './postgres/index.js';
export { createSqliteDriver } from './sqlite/index.js';
export { createMssqlDriver } from './mssql/index.js';
export { createOracleDriver } from './oracle/index.js';
export { createMongoDriver } from './mongodb/index.js';
export { createRedisDriver } from './redis/index.js';

import { registerDriver } from './registry.js';
import { createMysqlDriver } from './mysql/index.js';
import { createPostgresDriver } from './postgres/index.js';
import { createSqliteDriver } from './sqlite/index.js';
import { createMssqlDriver } from './mssql/index.js';
import { createOracleDriver } from './oracle/index.js';
import { createMongoDriver } from './mongodb/index.js';
import { createRedisDriver } from './redis/index.js';

/** Register every built-in driver. Call once at process start. */
export function registerBuiltinDrivers(): void {
  registerDriver(createMysqlDriver('mysql'));
  registerDriver(createMysqlDriver('mariadb'));
  registerDriver(createPostgresDriver());
  registerDriver(createSqliteDriver());
  registerDriver(createMssqlDriver());
  registerDriver(createOracleDriver());
  registerDriver(createMongoDriver());
  registerDriver(createRedisDriver());
}
export * from './common/type-map.js';
export { diffTables, isDestructiveDelta } from './common/table-diff.js';

export { relax as relaxMongo } from './mongodb/values.js';
