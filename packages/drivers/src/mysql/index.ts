import { mysqlMonitor } from './monitor.js';
import { mysqlDataSql } from './dml.js';
import { mysqlListColumns } from './columns.js';
import type { DatabaseDriver, DriverCapabilities, DriverSession } from '../types.js';
import { mysqlDdl } from './ddl.js';
import { MARIADB_TYPES, MYSQL_TYPES } from '../common/data-types.js';
import {
  MYSQL_PRIVILEGES,
  mysqlDefinition,
  mysqlGetUser,
  mysqlListPrivileges,
} from './definitions.js';
import {
  mysqlCreateEvent,
  mysqlCreateRoutine,
  mysqlCreateTriggerDesign,
  mysqlCreateView,
  mysqlPrivilegeChanges,
  mysqlSaveSequence,
  mysqlSaveUser,
} from './objects.js';
import {
  mysqlGetDDL,
  mysqlListDatabases,
  mysqlListObjects,
  mysqlServerInfo,
  mysqlTableStructure,
} from './metadata.js';
import { MysqlSession, openMysqlSession, type MysqlFlavor } from './session.js';

function caps(flavor: MysqlFlavor): DriverCapabilities {
  return {
    kind: 'sql',
    databases: true,
    schemas: false,
    databaseScopedSessions: false,
    objectTypes:
      flavor === 'mariadb'
        ? ['table', 'view', 'function', 'procedure', 'trigger', 'event', 'sequence', 'index']
        : ['table', 'view', 'function', 'procedure', 'trigger', 'event', 'index'],
    serverObjectTypes: ['user'],
    transactions: true,
    transactionalDdl: false,
    explain: true,
    explainAnalyze: true,
    cancelQuery: true,
    streaming: true,
    identifierQuote: ['`', '`'],
    paramStyle: 'question',
    maintenance: ['analyze', 'optimize', 'check', 'repair'],
    processList: true,
    killProcess: true,
    killQuery: true,
    serverVariables: true,
    editVariables: true,
    serverStatus: true,
    userManagement: true,
    userFields: [
      'host',
      'locked',
      'passwordExpired',
      'maxQueriesPerHour',
      'maxUpdatesPerHour',
      'maxConnectionsPerHour',
      'maxUserConnections',
    ],
    columnReorder: true,
    fullJoin: false,
    dataTypes: flavor === 'mariadb' ? MARIADB_TYPES : MYSQL_TYPES,
    nativeDumpTool: 'mysqldump',
  };
}

function asMysql(s: DriverSession): MysqlSession {
  if (!(s instanceof MysqlSession)) throw new Error('Session does not belong to the MySQL driver');
  return s;
}

export function createMysqlDriver(flavor: MysqlFlavor = 'mysql'): DatabaseDriver {
  return {
    ...mysqlDdl,
    ...mysqlDataSql,
    engine: flavor,
    capabilities: caps(flavor),
    monitor: mysqlMonitor(asMysql),
    connect: (config) => openMysqlSession(config, flavor),
    getServerInfo: (s) => mysqlServerInfo(asMysql(s)),
    listDatabases: (s) => mysqlListDatabases(asMysql(s)),
    listSchemas: async () => [],
    listObjects: (s, path, type) => mysqlListObjects(asMysql(s), path, type),
    getTableStructure: (s, ref) => mysqlTableStructure(asMysql(s), ref),
    listColumns: (s, path) => mysqlListColumns(asMysql(s), path),
    getDDL: (s, ref) => mysqlGetDDL(asMysql(s), ref),
    buildCreateView: mysqlCreateView,
    buildCreateRoutine: mysqlCreateRoutine,
    buildCreateTrigger: mysqlCreateTriggerDesign,
    buildCreateEvent: mysqlCreateEvent,
    buildSaveSequence: mysqlSaveSequence,
    buildSaveUser: mysqlSaveUser,
    buildPrivilegeChanges: mysqlPrivilegeChanges,
    privileges: MYSQL_PRIVILEGES,
    getDefinition: (s, ref) => mysqlDefinition(asMysql(s), ref),
    getUser: (s, key) => mysqlGetUser(asMysql(s), key),
    listPrivileges: (s, key) => mysqlListPrivileges(asMysql(s), key),
  };
}

export { MysqlSession };
