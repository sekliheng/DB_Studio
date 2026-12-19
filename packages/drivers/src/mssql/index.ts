import { NotSupportedError } from '../common/errors.js';
import { MSSQL_TYPES } from '../common/data-types.js';
import type { DatabaseDriver, DriverCapabilities, DriverSession } from '../types.js';
import { mssqlDdl } from './ddl.js';
import { mssqlDefinition, mssqlGetDDL } from './definitions.js';
import { mssqlDataSql } from './dml.js';
import {
  mssqlListColumns,
  mssqlListDatabases,
  mssqlListObjects,
  mssqlListSchemas,
  mssqlServerInfo,
  mssqlTableStructure,
} from './metadata.js';
import {
  mssqlCreateRoutine,
  mssqlCreateTrigger,
  mssqlCreateView,
  mssqlSaveSequence,
  mssqlUnsupported,
} from './objects.js';
import { MssqlSession, openMssqlSession } from './session.js';

const capabilities: DriverCapabilities = {
  kind: 'sql',
  databases: true,
  schemas: true,
  // USE switches database within a session.
  databaseScopedSessions: false,
  objectTypes: [
    'table',
    'view',
    'function',
    'procedure',
    'trigger',
    'sequence',
    'index',
    'synonym',
  ],
  serverObjectTypes: [],
  transactions: true,
  transactionalDdl: true,
  explain: true,
  explainAnalyze: true,
  cancelQuery: true,
  streaming: true,
  identifierQuote: ['[', ']'],
  paramStyle: 'named',
  maintenance: [],
  processList: false,
  killProcess: false,
  serverVariables: false,
  userManagement: false,
  columnReorder: false,
  fullJoin: true,
  dataTypes: MSSQL_TYPES,
};

function asMssql(s: DriverSession): MssqlSession {
  if (!(s instanceof MssqlSession))
    throw new Error('Session does not belong to the SQL Server driver');
  return s;
}

export function createMssqlDriver(): DatabaseDriver {
  return {
    ...mssqlDdl,
    ...mssqlDataSql,
    ...mssqlUnsupported,
    engine: 'mssql',
    capabilities,
    connect: (config) => openMssqlSession(config),
    getServerInfo: (s) => mssqlServerInfo(asMssql(s)),
    listDatabases: (s) => mssqlListDatabases(asMssql(s)),
    listSchemas: (s, db) => mssqlListSchemas(asMssql(s), db),
    listObjects: (s, path, type) => mssqlListObjects(asMssql(s), path, type),
    getTableStructure: (s, ref) => mssqlTableStructure(asMssql(s), ref),
    listColumns: (s, path) => mssqlListColumns(asMssql(s), path),
    getDDL: (s, ref) => mssqlGetDDL(asMssql(s), ref),
    buildCreateView: mssqlCreateView,
    buildCreateRoutine: mssqlCreateRoutine,
    buildCreateTrigger: mssqlCreateTrigger,
    buildSaveSequence: mssqlSaveSequence,
    privileges: {},
    getDefinition: (s, ref) => mssqlDefinition(asMssql(s), ref),
    getUser: async () => {
      throw new NotSupportedError('User management', 'SQL Server');
    },
    listPrivileges: async () => {
      throw new NotSupportedError('Privilege management', 'SQL Server');
    },
  };
}

export { MssqlSession };
