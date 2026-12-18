import type { Engine } from '@dbstudio/shared';
import type { DatabaseDriver } from './types.js';

const drivers = new Map<Engine, DatabaseDriver>();

export function registerDriver(driver: DatabaseDriver): void {
  drivers.set(driver.engine, driver);
}

export function getDriver(engine: Engine): DatabaseDriver {
  const d = drivers.get(engine);
  if (!d) throw new Error(`No driver registered for engine "${engine}"`);
  return d;
}

export function registeredEngines(): Engine[] {
  return [...drivers.keys()];
}

/** Test helper. */
export function clearDrivers(): void {
  drivers.clear();
}
