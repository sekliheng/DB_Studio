import type { DesignAction, DesignResult } from '@dbstudio/shared';
import { diffTables, isDestructiveDelta } from './table-diff.js';
import { diffPrivileges } from './privileges.js';
import type { DatabaseDriver } from '../types.js';

type Plan = Omit<DesignResult, 'executed' | 'durationMs'>;

/** Turn a designer action into the statements to preview or run. Pure: no I/O. */
export function buildDesign(driver: DatabaseDriver, action: DesignAction, database?: string): Plan {
  const warnings: string[] = [];
  const withDb = <T extends { database?: string }>(o: T): T =>
    database && !o.database ? { ...o, database } : o;
  switch (action.kind) {
    case 'createTable':
      return {
        statements: driver.buildCreateTable(withDb(action.table)),
        destructive: false,
        warnings,
      };
    case 'alterTable': {
      const diff = {
        before: withDb(action.before),
        after: withDb(action.after),
        renamedColumns: action.renamedColumns,
      };
      const delta = diffTables(diff);
      if (delta.orderChanged && !driver.capabilities.columnReorder)
        warnings.push('columnOrderIgnored');
      warnings.push(...(driver.alterTableWarnings?.(diff) ?? []));
      return {
        statements: driver.buildAlterTable(diff),
        destructive: isDestructiveDelta(delta),
        warnings,
      };
    }
    case 'saveView': {
      const v = withDb(action.view);
      // Materialized views and renamed views are dropped and re-created.
      const drops = Boolean(action.replace && (v.materialized || action.replace.name !== v.name));
      return {
        statements: driver.buildCreateView(v, { replace: action.replace }),
        destructive: drops,
        warnings,
      };
    }
    case 'saveRoutine':
      return {
        statements: driver.buildCreateRoutine(withDb(action.routine), { replace: action.replace }),
        destructive: false,
        warnings,
      };
    case 'saveTrigger':
      return {
        statements: driver.buildCreateTrigger(withDb(action.trigger), { replace: action.replace }),
        destructive: false,
        warnings,
      };
    case 'saveEvent':
      return {
        statements: driver.buildCreateEvent(withDb(action.event), { replace: action.replace }),
        destructive: false,
        warnings,
      };
    case 'saveSequence':
      return {
        statements: driver.buildSaveSequence(
          withDb(action.sequence),
          action.before && withDb(action.before),
        ),
        destructive: false,
        warnings,
      };
    case 'createIndex':
      return {
        statements: driver.buildCreateIndex(withDb(action.table), action.index),
        destructive: false,
        warnings,
      };
    case 'drop':
      return {
        statements: driver.buildDrop(withDb(action.ref), { cascade: action.cascade }),
        destructive: true,
        warnings,
      };
    case 'rename':
      return {
        statements: driver.buildRename(withDb(action.ref), action.newName),
        destructive: false,
        warnings,
      };
    case 'truncate':
      return { statements: driver.buildTruncate(withDb(action.ref)), destructive: true, warnings };
    case 'saveUser':
      return {
        statements: driver.buildSaveUser(action.user, action.before),
        // Taking a login out of a database drops its user there.
        destructive: Boolean(
          action.before?.databaseUsers?.some(
            (m) => !action.user.databaseUsers?.some((n) => n.database === m.database),
          ),
        ),
        warnings,
      };
    case 'privileges': {
      const delta = diffPrivileges(action.before, action.after);
      const statements = driver.buildPrivilegeChanges(action.user, action.before, action.after);
      return {
        statements,
        destructive: Boolean(delta.revoke.length || delta.revokeGrantOption.length),
        warnings,
      };
    }
  }
}
