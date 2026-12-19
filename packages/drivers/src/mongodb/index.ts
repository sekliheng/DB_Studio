import type { BSON } from 'mongodb';
import { formatMongo, type ProcessInfo } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import { checkId, clip, num, text } from '../common/monitor.js';
import { NOSQL_CAPABILITIES, noSqlGenerators } from '../common/nosql.js';
import type { DatabaseDriver, DriverSession, ServerMonitor } from '../types.js';
import { mongoOps } from './ops.js';
import { MongoSession, openMongoSession, toMongoError } from './session.js';
import { canonical, relax } from './values.js';

function asMongo(s: DriverSession): MongoSession {
  if (!(s instanceof MongoSession))
    throw new Error('Session does not belong to the MongoDB driver');
  return s;
}

async function admin(s: DriverSession, command: BSON.Document): Promise<BSON.Document> {
  try {
    return await asMongo(s).client.db('admin').command(command);
  } catch (err) {
    throw toMongoError(err);
  }
}

const KILL = /^db\.adminCommand\(\{ killOp: 1, op: (\d+) \}\)$/;

/** Settings whose values are secrets. */
const SECRET = /password|keyfile|secret/i;

const monitor: ServerMonitor = {
  async listProcesses(s) {
    const ops = await asMongo(s)
      .client.db('admin')
      .aggregate([{ $currentOp: { allUsers: true, idleConnections: true } }])
      .toArray()
      .catch((err: unknown) => {
        throw toMongoError(err);
      });
    return ops
      .filter((o) => o.client || o.active)
      .map((o): ProcessInfo => ({
        id: String(o.opid ?? `conn${o.connectionId}`),
        user: text(o.effectiveUsers?.[0]?.user),
        host: text(o.client),
        database: text(o.ns),
        state: o.active ? String(o.op ?? 'active') : 'idle',
        seconds: num(o.secs_running),
        sql: o.active && o.command ? clip(formatMongo(relax(canonical(o.command)), 0)) : undefined,
        program: text(o.appName ?? o.clientMetadata?.driver?.name),
        self: Boolean(o.active && o.command?.pipeline?.[0]?.$currentOp),
      }));
  },
  buildKill: (id) => [
    `db.adminCommand({ killOp: 1, op: ${checkId(id, /^\d+$/, 'operation id')} })`,
  ],
  async run(s, statement) {
    const op = KILL.exec(statement)?.[1];
    if (!op) throw new DriverError({ message: 'Unknown statement', code: 'NOT_SUPPORTED' });
    await admin(s, { killOp: 1, op: Number(op) });
  },
  async listVariables(s) {
    const { ok: _ok, ...params } = await admin(s, { getParameter: '*' });
    return Object.entries(params)
      .filter(([k]) => !k.startsWith('$') && k !== 'operationTime')
      .map(([name, v]) => ({
        name,
        value: SECRET.test(name)
          ? '••••••'
          : typeof v === 'object'
            ? formatMongo(relax(canonical(v)), 0)
            : String(v),
        editable: false,
      }));
  },
  buildSetVariable: () => {
    throw new DriverError({
      message: 'MongoDB parameters are not changed here',
      code: 'NOT_SUPPORTED',
    });
  },
  async getStatus(s) {
    const st = await admin(s, { serverStatus: 1 });
    const counters: { name: string; value: string }[] = [];
    for (const group of ['connections', 'opcounters', 'network', 'mem', 'metrics.document']) {
      const g = group.split('.').reduce<BSON.Document | undefined>((o, k) => o?.[k], st);
      for (const [k, v] of Object.entries(g ?? {}))
        if (typeof v !== 'object' || v === null || 'toNumber' in v)
          counters.push({ name: `${group}.${k}`, value: String(v) });
    }
    return {
      at: new Date().toISOString(),
      connections: num(st.connections?.current),
      active: num(st.connections?.active),
      queries: Object.values((st.opcounters ?? {}) as Record<string, unknown>).reduce<number>(
        (n, v) => n + (num(v) ?? 0),
        0,
      ),
      bytesIn: num(st.network?.bytesIn),
      bytesOut: num(st.network?.bytesOut),
      uptimeSeconds: num(st.uptime),
      counters,
    };
  },
};

export function createMongoDriver(): DatabaseDriver {
  const ops = mongoOps(asMongo);
  return {
    ...noSqlGenerators('mongodb', 'MongoDB'),
    capabilities: { ...NOSQL_CAPABILITIES, kind: 'document', objectTypes: ['collection'] },
    monitor,
    mongo: ops,
    connect: openMongoSession,

    async getServerInfo(s) {
      const info = await admin(s, { buildInfo: 1 });
      const status = await admin(s, { serverStatus: 1 }).catch(() => undefined);
      const who = await admin(s, { connectionStatus: 1 });
      return {
        engine: 'mongodb',
        version: `MongoDB ${info.version}`,
        versionNumber: String(info.version),
        uptimeSeconds: num(status?.uptime),
        currentUser: text(who.authInfo?.authenticatedUsers?.[0]?.user),
        extra: {
          ...(status?.storageEngine?.name ? { 'Storage engine': status.storageEngine.name } : {}),
          ...(status?.repl?.setName ? { 'Replica set': status.repl.setName } : {}),
        },
      };
    },

    async listDatabases(s) {
      const r = await admin(s, { listDatabases: 1, nameOnly: true, authorizedDatabases: true });
      const names = (r.databases as { name: string }[]).map((d) => d.name);
      const own = asMongo(s).config.database;
      return [...new Set([...names, ...(own ? [own] : [])])].sort();
    },

    async listObjects(s, path, type) {
      if (type !== 'collection' || !path.database) return [];
      const db = asMongo(s).client.db(path.database);
      try {
        const list = await db.listCollections({}, { nameOnly: false }).toArray();
        const rows = list.filter((c) => !c.name.startsWith('system.'));
        // One storage read per collection; skipped for very large databases.
        const stats = await Promise.all(
          rows.map((c) =>
            rows.length > 300 || c.type === 'view'
              ? undefined
              : db
                  .collection(c.name)
                  .aggregate([{ $collStats: { storageStats: {} } }])
                  .next()
                  .catch(() => undefined),
          ),
        );
        return rows
          .map((c, i) => ({
            type: 'collection' as const,
            database: path.database,
            name: c.name,
            rowCount: num(stats[i]?.storageStats?.count),
            sizeBytes: num(stats[i]?.storageStats?.size),
            comment: c.type === 'view' ? 'view' : undefined,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
      } catch (err) {
        throw toMongoError(err);
      }
    },

    /** The shell commands that would recreate the collection and its indexes. */
    async getDDL(s, ref) {
      const db = asMongo(s).client.db(ref.database);
      try {
        const [c] = await db.listCollections({ name: ref.name }, { nameOnly: false }).toArray();
        if (!c)
          throw new DriverError({
            message: `Collection ${ref.name} was not found.`,
            code: 'NOT_FOUND',
          });
        const name = JSON.stringify(ref.name);
        const options = (c as { options?: BSON.Document }).options ?? {};
        const out = [
          `db.createCollection(${name}${Object.keys(options).length ? `, ${formatMongo(relax(canonical(options)))}` : ''});`,
        ];
        if (c.type !== 'view')
          for (const i of await ops.listIndexes(s, {
            database: ref.database!,
            collection: ref.name,
          })) {
            if (i.name === '_id_') continue;
            const opts = {
              name: i.name,
              ...(i.unique ? { unique: true } : {}),
              ...(i.sparse ? { sparse: true } : {}),
              ...(i.expireAfterSeconds != null ? { expireAfterSeconds: i.expireAfterSeconds } : {}),
              ...(i.partialFilterExpression
                ? { partialFilterExpression: i.partialFilterExpression }
                : {}),
            };
            out.push(
              `db.getCollection(${name}).createIndex(${formatMongo(i.keys, 0)}, ${formatMongo(opts, 0)});`,
            );
          }
        return out.join('\n\n');
      } catch (err) {
        throw toMongoError(err);
      }
    },
  };
}
