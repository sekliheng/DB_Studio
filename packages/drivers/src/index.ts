export type * from './types.js';
export * from './registry.js';
export { DriverError, NotSupportedError, isConnectionLost } from './common/errors.js';
export { toCell } from './common/values.js';
export { buildDesign } from './common/design.js';
export { createMysqlDriver } from './mysql/index.js';
export { createPostgresDriver } from './postgres/index.js';

import { registerDriver } from './registry.js';
import { createMysqlDriver } from './mysql/index.js';
import { createPostgresDriver } from './postgres/index.js';

/** Register every built-in driver. Call once at process start. */
export function registerBuiltinDrivers(): void {
  registerDriver(createMysqlDriver('mysql'));
  registerDriver(createMysqlDriver('mariadb'));
  registerDriver(createPostgresDriver());
}
