import { pgMonitor } from './monitor.js';
import { pgDataSql } from './dml.js';
import { pgListColumns } from './columns.js';
import type { DatabaseDriver, DriverCapabilities, DriverSession } from '../types.js';
import { pgDdl } from './ddl.js';
import { NotSupportedError } from '../common/errors.js';
import { PG_TYPES } from '../common/data-types.js';
import { PG_PRIVILEGES, pgDefinition, pgGetUser, pgListPrivileges } from './definitions.js';
import {
  pgCreateRoutine,
  pgCreateTrigger,
  pgCreateView,
  pgPrivilegeChanges,
  pgSaveSequence,
  pgSaveUser,
} from './objects.js';
import {
  pgGetDDL,
  pgListDatabases,
  pgListObjects,
  pgListSchemas,
  pgServerInfo,
  pgTableStructure,
} from './metadata.js';
import { openPgSession, PgSession } from './session.js';

const capabilities: DriverCapabilities = {
  kind: 'sql',
  databases: true,
  schemas: true,
  databaseScopedSessions: true,
  objectTypes: [
    'table',
    'view',
    'materializedView',
    'function',
    'procedure',
    'trigger',
    'sequence',
    'index',
  ],
  serverObjectTypes: ['user', 'role'],
  transactions: true,
  transactionalDdl: true,
  explain: true,
  explainAnalyze: true,
  cancelQuery: true,
  streaming: true,
  identifierQuote: ['"', '"'],
  paramStyle: 'dollar',
  maintenance: ['analyze', 'vacuum', 'vacuumFull', 'reindex'],
  processList: true,
  killProcess: true,
  killQuery: true,
  serverVariables: true,
  editVariables: true,
  serverStatus: true,
  userManagement: true,
  userFields: [
    'login',
    'superuser',
    'createDb',
    'createRole',
    'inherit',
    'replication',
    'bypassRls',
    'connectionLimit',
    'validUntil',
    'memberOf',
  ],
  columnReorder: false,
  fullJoin: true,
  dataTypes: PG_TYPES,
  nativeDumpTool: 'pg_dump',
};

function asPg(s: DriverSession): PgSession {
  if (!(s instanceof PgSession))
    throw new Error('Session does not belong to the PostgreSQL driver');
  return s;
}

export function createPostgresDriver(): DatabaseDriver {
  return {
    ...pgDdl,
    ...pgDataSql,
    engine: 'postgres',
    capabilities,
    monitor: pgMonitor(asPg),
    connect: (config) => openPgSession(config),
    getServerInfo: (s) => pgServerInfo(asPg(s)),
    listDatabases: (s) => pgListDatabases(asPg(s)),
    listSchemas: (s) => pgListSchemas(asPg(s)),
    listObjects: (s, path, type) => pgListObjects(asPg(s), path, type),
    getTableStructure: (s, ref) => pgTableStructure(asPg(s), ref),
    listColumns: (s, path) => pgListColumns(asPg(s), path),
    getDDL: (s, ref) => pgGetDDL(asPg(s), ref),
    buildCreateView: pgCreateView,
    buildCreateRoutine: pgCreateRoutine,
    buildCreateTrigger: pgCreateTrigger,
    buildCreateEvent: () => {
      throw new NotSupportedError('Events', 'postgres');
    },
    buildSaveSequence: pgSaveSequence,
    buildSaveUser: pgSaveUser,
    buildPrivilegeChanges: pgPrivilegeChanges,
    privileges: PG_PRIVILEGES,
    getDefinition: (s, ref) => pgDefinition(asPg(s), ref),
    getUser: (s, key) => pgGetUser(asPg(s), key),
    listPrivileges: (s, key) => pgListPrivileges(asPg(s), key),
  };
}

export { PgSession };
