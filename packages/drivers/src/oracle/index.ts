import { oracleMonitor } from './monitor.js';
import { ORACLE_TYPES } from '../common/data-types.js';
import type { DatabaseDriver, DriverCapabilities, DriverSession } from '../types.js';
import { oracleDdl } from './ddl.js';
import { oracleDefinition, oracleGetDDL } from './definitions.js';
import { oracleDataSql } from './dml.js';
import {
  oracleListColumns,
  oracleListObjects,
  oracleListSchemas,
  oracleServerInfo,
  oracleTableStructure,
} from './metadata.js';
import {
  oracleCreateRoutine,
  oracleCreateTrigger,
  oracleCreateView,
  oracleSaveSequence,
  oracleUnsupported,
} from './objects.js';
import {
  ORACLE_PRIVILEGES,
  oracleGetUser,
  oracleListPrivileges,
  oraclePrivilegeChanges,
  oracleSaveUser,
} from './users.js';
import { OracleSession, openOracleSession } from './session.js';

const capabilities: DriverCapabilities = {
  kind: 'sql',
  // One database (service) per connection; schemas are users.
  databases: false,
  schemas: true,
  databaseScopedSessions: false,
  objectTypes: [
    'table',
    'view',
    'materializedView',
    'function',
    'procedure',
    'package',
    'trigger',
    'sequence',
    'index',
    'synonym',
  ],
  serverObjectTypes: ['user', 'role'],
  transactions: true,
  // Every DDL statement commits implicitly.
  transactionalDdl: false,
  explain: true,
  explainAnalyze: false,
  cancelQuery: true,
  streaming: true,
  identifierQuote: ['"', '"'],
  paramStyle: 'colon',
  maintenance: [],
  processList: true,
  killProcess: true,
  killQuery: true,
  serverVariables: true,
  editVariables: true,
  serverStatus: true,
  userManagement: true,
  userFields: ['locked', 'passwordExpired', 'defaultTablespace', 'quota', 'profile', 'memberOf'],
  columnReorder: false,
  fullJoin: true,
  dataTypes: ORACLE_TYPES,
};

function asOracle(s: DriverSession): OracleSession {
  if (!(s instanceof OracleSession))
    throw new Error('Session does not belong to the Oracle driver');
  return s;
}

export function createOracleDriver(): DatabaseDriver {
  return {
    ...oracleDdl,
    ...oracleDataSql,
    ...oracleUnsupported,
    engine: 'oracle',
    capabilities,
    monitor: oracleMonitor(asOracle),
    connect: (config) => openOracleSession(config),
    getServerInfo: (s) => oracleServerInfo(asOracle(s)),
    listDatabases: async () => [],
    listSchemas: (s) => oracleListSchemas(asOracle(s)),
    listObjects: (s, path, type) => oracleListObjects(asOracle(s), path, type),
    getTableStructure: (s, ref) => oracleTableStructure(asOracle(s), ref),
    listColumns: (s, path) => oracleListColumns(asOracle(s), path),
    getDDL: (s, ref) => oracleGetDDL(asOracle(s), ref),
    buildCreateView: oracleCreateView,
    buildCreateRoutine: oracleCreateRoutine,
    buildCreateTrigger: oracleCreateTrigger,
    buildSaveSequence: oracleSaveSequence,
    privileges: ORACLE_PRIVILEGES,
    getDefinition: (s, ref) => oracleDefinition(asOracle(s), ref),
    getUser: (s, key) => oracleGetUser(asOracle(s), key),
    listPrivileges: (s, key) => oracleListPrivileges(asOracle(s), key),
    buildSaveUser: oracleSaveUser,
    buildPrivilegeChanges: oraclePrivilegeChanges,
  };
}

export { OracleSession };
