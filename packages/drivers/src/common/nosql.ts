import type { DriverCapabilities, Engine } from '@dbstudio/shared';
import type { DatabaseDriver, DriverSession } from '../types.js';
import { NotSupportedError } from './errors.js';

/**
 * Capabilities of engines without SQL. Their data operations are in `driver.mongo` / `driver.redis`.
 */
export const NOSQL_CAPABILITIES: DriverCapabilities = {
  kind: 'document',
  databases: true,
  schemas: false,
  databaseScopedSessions: false,
  serverObjectTypes: [],
  objectTypes: [],
  transactions: false,
  transactionalDdl: false,
  explain: false,
  explainAnalyze: false,
  cancelQuery: false,
  streaming: false,
  identifierQuote: ['"', '"'],
  paramStyle: 'question',
  maintenance: [],
  processList: true,
  killProcess: true,
  killQuery: false,
  serverVariables: true,
  editVariables: false,
  serverStatus: true,
  userManagement: false,
  userFields: [],
  columnReorder: false,
  fullJoin: false,
  dataTypes: [],
};

/**
 * The SQL half of the session contract, refused. Routes that run SQL text can therefore never
 * reach a NoSQL server, whatever the client sends.
 */
export abstract class NoSqlSession implements DriverSession {
  readonly id = crypto.randomUUID();
  readonly inTransaction = false;
  abstract readonly engineLabel: string;
  abstract ping(): Promise<void>;
  abstract close(): Promise<void>;

  #no(what: string): never {
    throw new NotSupportedError(what, this.engineLabel);
  }
  async query(): Promise<never> {
    return this.#no('SQL');
  }
  stream(): never {
    return this.#no('SQL');
  }
  async cancel(): Promise<void> {}
  async explain(): Promise<never> {
    return this.#no('Explain');
  }
  async beginTransaction(): Promise<never> {
    return this.#no('A transaction');
  }
  async commit(): Promise<never> {
    return this.#no('A transaction');
  }
  async rollback(): Promise<never> {
    return this.#no('A transaction');
  }
  async setContext(): Promise<void> {}
}

const SQL_METHODS = [
  'qualify',
  'buildCreateTable',
  'buildAlterTable',
  'buildDrop',
  'buildCreateIndex',
  'buildRename',
  'buildTruncate',
  'buildCreateView',
  'buildCreateRoutine',
  'buildCreateTrigger',
  'buildCreateEvent',
  'buildSaveSequence',
  'buildSaveUser',
  'buildPrivilegeChanges',
  'buildSelectPage',
  'buildCount',
  'buildRowChanges',
  'buildSelect',
  'buildInsertRows',
  'buildDeleteAll',
  'buildAfterLoad',
  'buildQuery',
] as const satisfies (keyof DatabaseDriver)[];

type SqlMethods = Pick<DatabaseDriver, (typeof SQL_METHODS)[number]>;

/** Every SQL generator, refusing. */
export function noSqlGenerators(engine: Engine, label: string) {
  const refuse = (): never => {
    throw new NotSupportedError('SQL', label);
  };
  const refuseAsync = async (): Promise<never> => refuse();
  return {
    engine,
    ...(Object.fromEntries(SQL_METHODS.map((m) => [m, refuse])) as unknown as SqlMethods),
    quoteIdent: (name: string) => JSON.stringify(name),
    privileges: {},
    listSchemas: async (): Promise<string[]> => [],
    listColumns: async () => [],
    getTableStructure: refuseAsync,
    getDefinition: refuseAsync,
    getUser: refuseAsync,
    listPrivileges: refuseAsync,
  };
}
