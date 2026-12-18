import { mysqlDataSql } from './dml.js';
import { mysqlListColumns } from './columns.js';
import type { DatabaseDriver, DriverCapabilities, DriverSession } from '../types.js';
import { mysqlDdl } from './ddl.js';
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
    serverVariables: true,
    userManagement: true,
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
    connect: (config) => openMysqlSession(config, flavor),
    getServerInfo: (s) => mysqlServerInfo(asMysql(s)),
    listDatabases: (s) => mysqlListDatabases(asMysql(s)),
    listSchemas: async () => [],
    listObjects: (s, path, type) => mysqlListObjects(asMysql(s), path, type),
    getTableStructure: (s, ref) => mysqlTableStructure(asMysql(s), ref),
    listColumns: (s, path) => mysqlListColumns(asMysql(s), path),
    getDDL: (s, ref) => mysqlGetDDL(asMysql(s), ref),
  };
}

export { MysqlSession };
