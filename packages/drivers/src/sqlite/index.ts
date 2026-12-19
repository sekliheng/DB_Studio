import { sqliteMonitor } from './monitor.js';
import { SQLITE_TYPES } from '../common/data-types.js';
import { NotSupportedError } from '../common/errors.js';
import type { DatabaseDriver, DriverCapabilities, DriverSession } from '../types.js';
import { needsRebuild, sqliteDdl } from './ddl.js';
import { diffTables } from '../common/table-diff.js';
import { sqliteDataSql } from './dml.js';
import {
  sqliteDefinition,
  sqliteGetDDL,
  sqliteListColumns,
  sqliteListDatabases,
  sqliteListObjects,
  sqliteServerInfo,
  sqliteTableStructure,
} from './metadata.js';
import { sqliteCreateTrigger, sqliteCreateView, sqliteUnsupported } from './objects.js';
import { openSqliteSession, SqliteSession } from './session.js';

const capabilities: DriverCapabilities = {
  kind: 'sql',
  // `main` plus any attached databases.
  databases: true,
  schemas: false,
  databaseScopedSessions: false,
  objectTypes: ['table', 'view', 'trigger', 'index'],
  serverObjectTypes: [],
  transactions: true,
  transactionalDdl: true,
  explain: true,
  explainAnalyze: false,
  cancelQuery: true,
  streaming: true,
  identifierQuote: ['"', '"'],
  paramStyle: 'question',
  maintenance: ['analyze', 'vacuum', 'reindex'],
  processList: false,
  killProcess: false,
  killQuery: false,
  serverVariables: true,
  editVariables: false,
  serverStatus: false,
  userManagement: false,
  userFields: [],
  // Column order changes go through a table rebuild.
  columnReorder: true,
  fullJoin: true,
  dataTypes: SQLITE_TYPES,
};

function asSqlite(s: DriverSession): SqliteSession {
  if (!(s instanceof SqliteSession))
    throw new Error('Session does not belong to the SQLite driver');
  return s;
}

export function createSqliteDriver(): DatabaseDriver {
  return {
    ...sqliteDdl,
    ...sqliteDataSql,
    ...sqliteUnsupported,
    engine: 'sqlite',
    capabilities,
    monitor: sqliteMonitor(asSqlite),
    connect: (config) => openSqliteSession(config),
    getServerInfo: (s) => sqliteServerInfo(asSqlite(s)),
    listDatabases: (s) => sqliteListDatabases(asSqlite(s)),
    listSchemas: async () => [],
    listObjects: (s, path, type) => sqliteListObjects(asSqlite(s), path, type),
    getTableStructure: (s, ref) => sqliteTableStructure(asSqlite(s), ref),
    listColumns: (s, path) => sqliteListColumns(asSqlite(s), path),
    getDDL: (s, ref) => sqliteGetDDL(asSqlite(s), ref),
    buildCreateView: sqliteCreateView,
    buildCreateTrigger: sqliteCreateTrigger,
    privileges: {},
    alterTableWarnings: (diff) =>
      needsRebuild(diffTables(diff), diff.before) ? ['tableRebuilt'] : [],
    getDefinition: (s, ref) => sqliteDefinition(asSqlite(s), ref),
    getUser: async () => {
      throw new NotSupportedError('Users', 'sqlite');
    },
    listPrivileges: async () => {
      throw new NotSupportedError('Privileges', 'sqlite');
    },
  };
}

export { SqliteSession };
