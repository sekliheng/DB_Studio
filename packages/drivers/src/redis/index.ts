import type { ProcessInfo, ServerVariable } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import { checkId, num, text } from '../common/monitor.js';
import { NOSQL_CAPABILITIES, noSqlGenerators } from '../common/nosql.js';
import type { DatabaseDriver, DriverSession, ServerMonitor } from '../types.js';
import { redisOps, SECRET_SETTING } from './ops.js';
import { openRedisSession, RedisSession } from './session.js';
import { parseCommand, showCommand } from './text.js';

function asRedis(s: DriverSession): RedisSession {
  if (!(s instanceof RedisSession)) throw new Error('Session does not belong to the Redis driver');
  return s;
}

/** INFO as section-less name → value pairs. */
async function info(s: DriverSession, section?: string): Promise<Map<string, string>> {
  const raw = String(await asRedis(s).call('INFO', ...(section ? [section] : [])));
  return new Map(
    raw
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)]),
  );
}

const monitor: ServerMonitor = {
  async listProcesses(s) {
    const r = asRedis(s);
    const me = String(await r.call('CLIENT', 'ID'));
    const raw = String(await r.call('CLIENT', 'LIST'));
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line): ProcessInfo => {
        const f = new Map(
          line.split(' ').map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]),
        );
        return {
          id: f.get('id') ?? '',
          user: f.get('user'),
          host: f.get('addr'),
          database: f.has('db') ? `db${f.get('db')}` : undefined,
          state: Number(f.get('idle')) > 0 ? 'idle' : 'active',
          seconds: num(f.get('idle')),
          sql: f.get('cmd'),
          program: f.get('name') || f.get('lib-name'),
          self: f.get('id') === me,
        };
      });
  },
  buildKill: (id) => [`CLIENT KILL ID ${checkId(id, /^\d+$/)}`],
  async listVariables(s) {
    const list = (await asRedis(s).call('CONFIG', 'GET', '*')) as Buffer[];
    const out: ServerVariable[] = [];
    for (let i = 0; i + 1 < list.length; i += 2) {
      const name = String(list[i]);
      const secret = SECRET_SETTING.test(name);
      const value = String(list[i + 1]);
      out.push({ name, value: secret && value ? '••••••' : value, editable: !secret });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  buildSetVariable: (name, value) => {
    checkId(name, /^[a-z][a-z0-9-]*$/i, 'setting name');
    if (SECRET_SETTING.test(name))
      throw new DriverError({ message: 'Passwords are not changed here', code: 'NOT_SUPPORTED' });
    return [showCommand(['CONFIG', 'SET', name, value])];
  },
  async run(s, statement) {
    await asRedis(s).call(...parseCommand(statement));
  },
  async getStatus(s) {
    const i = await info(s);
    return {
      at: new Date().toISOString(),
      connections: num(i.get('connected_clients')),
      active: num(i.get('blocked_clients')),
      queries: num(i.get('total_commands_processed')),
      bytesIn: num(i.get('total_net_input_bytes')),
      bytesOut: num(i.get('total_net_output_bytes')),
      uptimeSeconds: num(i.get('uptime_in_seconds')),
      counters: [...i].map(([name, value]) => ({ name, value })),
    };
  },
};

export function createRedisDriver(): DatabaseDriver {
  return {
    ...noSqlGenerators('redis', 'Redis'),
    capabilities: {
      ...NOSQL_CAPABILITIES,
      kind: 'keyValue',
      editVariables: true,
      // A connection is bound to its numbered database; SELECT would affect other tabs.
      databaseScopedSessions: true,
    },
    monitor,
    redis: redisOps(asRedis),
    connect: openRedisSession,

    async getServerInfo(s) {
      const i = await info(s);
      return {
        engine: 'redis',
        version: `Redis ${i.get('redis_version') ?? ''}`,
        versionNumber: i.get('redis_version'),
        uptimeSeconds: num(i.get('uptime_in_seconds')),
        currentUser: text(
          await asRedis(s)
            .call('ACL', 'WHOAMI')
            .catch(() => undefined),
        ),
        extra: Object.fromEntries(
          (
            [
              ['Mode', 'redis_mode'],
              ['Role', 'role'],
              ['Memory used', 'used_memory_human'],
              ['Clients', 'connected_clients'],
            ] as const
          ).flatMap(([label, k]) => (i.has(k) ? [[label, i.get(k)!]] : [])),
        ),
      };
    },

    /** Numbered databases, as db0 … db15. */
    async listDatabases(s) {
      const cfg = (await asRedis(s)
        .call('CONFIG', 'GET', 'databases')
        .catch(() => [])) as Buffer[];
      const used = [...(await info(s, 'keyspace')).keys()].map((k) => Number(k.slice(2)));
      // Managed servers refuse CONFIG: show the databases that hold keys.
      const count = Math.min(Number(cfg[1] ?? 0) || Math.max(1, ...used.map((n) => n + 1)), 256);
      return Array.from({ length: count }, (_, n) => `db${n}`);
    },

    listObjects: async () => [],
    getDDL: async () => {
      throw new DriverError({ message: 'Redis keys have no DDL', code: 'NOT_SUPPORTED' });
    },
  };
}
