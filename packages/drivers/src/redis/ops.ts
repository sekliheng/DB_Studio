import type { RedisChange, RedisKeyValue, RedisText, RedisType } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import type { DriverSession, RedisOps } from '../types.js';
import type { RedisSession } from './session.js';
import { parseCommand, showCommand, showReply, toArg, toText, type Arg } from './text.js';

/** Longest string value sent to the browser. */
const MAX_VALUE = 1024 * 1024;
const JSON_TYPE = 'ReJSON-RL';
/** Settings whose values are secrets. */
export const SECRET_SETTING = /pass|masterauth|masteruser|secret/i;

const bufs = (v: unknown) => v as Buffer[];
const int = (v: unknown) => Number(v);
const name = (v: unknown) => String(v);
const pairs = (list: Buffer[]): [RedisText, RedisText][] => {
  const out: [RedisText, RedisText][] = [];
  for (let i = 0; i + 1 < list.length; i += 2) out.push([toText(list[i]!), toText(list[i + 1]!)]);
  return out;
};

/** Commands that need the connection to themselves, or would change its state for other tabs. */
const UNAVAILABLE = new Set(
  `subscribe psubscribe ssubscribe unsubscribe punsubscribe sunsubscribe monitor sync psync quit
   reset hello auth select multi exec discard watch unwatch client|reply client|setname
   client|no-evict client|no-touch client|tracking client|caching readonly readwrite asking replconf`.split(
    /\s+/,
  ),
);
/** Commands that lose data or stop the server: confirmed every time. */
const DESTRUCTIVE = new Set(
  `flushall flushdb del unlink shutdown debug swapdb restore migrate failover replicaof slaveof
   cluster eval evalsha fcall script function module acl config xgroup`.split(/\s+/),
);
/** Not flagged readonly by the server, but harmless. */
const HARMLESS = new Set(
  `ping echo info time dbsize command lastsave role object memory latency slowlog client|list
   client|info client|getname client|id config|get acl|whoami acl|cat
   function|list function|stats module|list script|exists pubsub`.split(/\s+/),
);

/** Single commands; `listRemove` is the only change that takes two (see applyChange). */
function commands(c: RedisChange): Arg[][] {
  if (c.kind === 'delete') return [['UNLINK', ...c.keys.map(toArg)]];
  const key = toArg(c.key);
  switch (c.kind) {
    case 'set':
      return [['SET', key, toArg(c.value), 'KEEPTTL']];
    case 'jsonSet':
      return [['JSON.SET', key, '$', c.value]];
    case 'hashSet':
      return [
        ['HSET', key, toArg(c.field), toArg(c.value)],
        ...(c.oldField !== undefined && JSON.stringify(c.oldField) !== JSON.stringify(c.field)
          ? [['HDEL', key, toArg(c.oldField)]]
          : []),
      ];
    case 'hashDelete':
      return [['HDEL', key, ...c.fields.map(toArg)]];
    case 'listSet':
      return [['LSET', key, String(c.index), toArg(c.value)]];
    case 'listPush':
      return [[c.end === 'head' ? 'LPUSH' : 'RPUSH', key, toArg(c.value)]];
    case 'listRemove': {
      // Redis removes by value, so the item is first replaced by a marker nothing else equals.
      const marker = '__dbstudio_removed__';
      return [
        ['LSET', key, String(c.index), marker],
        ['LREM', key, '1', marker],
      ];
    }
    case 'setAdd':
      return [['SADD', key, toArg(c.member)]];
    case 'setRemove':
      return [['SREM', key, ...c.members.map(toArg)]];
    case 'zsetAdd':
      return [['ZADD', key, c.score, toArg(c.member)]];
    case 'zsetRemove':
      return [['ZREM', key, ...c.members.map(toArg)]];
    case 'streamAdd':
      return [['XADD', key, '*', ...c.fields.flatMap(([f, v]) => [toArg(f), toArg(v)])]];
    case 'streamDelete':
      return [['XDEL', key, ...c.ids]];
    case 'expire':
      return [c.seconds === null ? ['PERSIST', key] : ['EXPIRE', key, String(c.seconds)]];
    case 'rename':
      // Never overwrites another key.
      return [['RENAMENX', key, toArg(c.to)]];
  }
}

async function readValue(
  s: RedisSession,
  key: Arg,
  type: string,
  from: string,
  count: number,
): Promise<Partial<RedisKeyValue> & { length: number }> {
  const start = /^\d+$/.test(from) ? Number(from) : 0;
  const n = String(count);
  switch (type) {
    case 'string': {
      const length = int(await s.call('STRLEN', key));
      const value = (await s.call('GETRANGE', key, '0', String(MAX_VALUE - 1))) as Buffer;
      const cut = length > MAX_VALUE;
      // A cut may fall inside a character; drop the broken tail.
      let text = toText(value);
      for (let i = 1; cut && typeof text !== 'string' && i < 4; i++) {
        const t = toText(value.subarray(0, value.length - i));
        if (typeof t === 'string') text = t;
      }
      return { length, value: text, truncated: cut };
    }
    case 'hash': {
      const length = int(await s.call('HLEN', key));
      const [next, list] = (await s.call('HSCAN', key, from, 'COUNT', n)) as [Buffer, Buffer[]];
      return { length, rows: pairs(list), next: name(next) === '0' ? undefined : name(next) };
    }
    case 'list': {
      const length = int(await s.call('LLEN', key));
      const list = bufs(await s.call('LRANGE', key, String(start), String(start + count - 1)));
      return {
        length,
        rows: list.map((v, i) => [String(start + i), toText(v)]),
        next: start + list.length < length ? String(start + list.length) : undefined,
      };
    }
    case 'set': {
      const length = int(await s.call('SCARD', key));
      const [next, list] = (await s.call('SSCAN', key, from, 'COUNT', n)) as [Buffer, Buffer[]];
      return {
        length,
        rows: list.map((v) => [toText(v)]),
        next: name(next) === '0' ? undefined : name(next),
      };
    }
    case 'zset': {
      const length = int(await s.call('ZCARD', key));
      const list = bufs(
        await s.call('ZRANGE', key, String(start), String(start + count - 1), 'WITHSCORES'),
      );
      const rows = pairs(list);
      return {
        length,
        rows,
        next: start + rows.length < length ? String(start + rows.length) : undefined,
      };
    }
    case 'stream': {
      const length = int(await s.call('XLEN', key));
      // Newest first, continuing before the last id seen.
      const end = /^\d+-\d+$/.test(from) ? `(${from}` : '+';
      const list = (await s.call('XREVRANGE', key, end, '-', 'COUNT', n)) as [Buffer, Buffer[]][];
      const entries = list.map(([id, f]) => ({ id: name(id), fields: pairs(f) }));
      return { length, entries, next: entries.length === count ? entries.at(-1)!.id : undefined };
    }
    case JSON_TYPE: {
      const v = (await s.call('JSON.GET', key)) as Buffer;
      const cut = v.length > MAX_VALUE;
      return {
        length: v.length,
        value: toText(cut ? v.subarray(0, MAX_VALUE) : v),
        truncated: cut,
      };
    }
    default:
      throw new DriverError({
        message: `Keys of type ${type} are not shown`,
        code: 'NOT_SUPPORTED',
      });
  }
}

export function redisOps(as: (s: DriverSession) => RedisSession): RedisOps {
  async function inspect(s: DriverSession, line: string) {
    const args = parseCommand(line);
    const cmd = String(args[0]).toLowerCase();
    const sub = `${cmd}|${String(args[1] ?? '').toLowerCase()}`;
    if (UNAVAILABLE.has(cmd) || UNAVAILABLE.has(sub))
      throw new DriverError({
        message: `${cmd.toUpperCase()} is not available in this console.`,
        code: 'NOT_SUPPORTED',
      });
    if (HARMLESS.has(cmd) || HARMLESS.has(sub)) return { write: false, destructive: false };
    const [info] = (await as(s).call('COMMAND', 'INFO', cmd)) as [unknown[] | null];
    if (!info)
      throw new DriverError({ message: `Unknown command ${cmd.toUpperCase()}`, code: 'INVALID' });
    const flags = (info[2] as unknown[]).map(name);
    if (flags.includes('blocking') || args.some((a) => String(a).toLowerCase() === 'block'))
      throw new DriverError({
        message: `${cmd.toUpperCase()} waits for data, which this console does not support.`,
        code: 'NOT_SUPPORTED',
      });
    // Anything the server does not vouch for as read-only counts as a write.
    const write = !flags.includes('readonly');
    return { write, destructive: write && DESTRUCTIVE.has(cmd) };
  }

  return {
    async scan(s, q) {
      const r = as(s);
      const type = q.type && (q.type === 'json' ? JSON_TYPE : q.type);
      const keys: Buffer[] = [];
      let cursor = q.cursor;
      // SCAN may return few matches per step: continue until a page is full, but not for long.
      const until = Date.now() + 1500;
      do {
        const [next, found] = (await r.call(
          'SCAN',
          cursor,
          'MATCH',
          q.match,
          'COUNT',
          String(Math.max(q.count, 1000)),
          ...(type ? ['TYPE', type] : []),
        )) as [Buffer, Buffer[]];
        cursor = name(next);
        keys.push(...found);
      } while (cursor !== '0' && keys.length < q.count && Date.now() < until);
      const unique = [...new Map(keys.map((k) => [k.toString('latin1'), k])).values()];
      const pipe = r.client.pipeline();
      for (const k of unique) pipe.type(k).ttl(k);
      const meta = unique.length ? ((await pipe.exec()) ?? []) : [];
      return {
        cursor,
        keys: unique.map((k, i) => ({
          key: toText(k),
          type: typeName(name(meta[i * 2]?.[1])),
          ttl: int(meta[i * 2 + 1]?.[1] ?? -1),
        })),
      };
    },

    async get(s, q) {
      const r = as(s);
      const key = toArg(q.key);
      const type = name(await r.call('TYPE', key));
      if (type === 'none')
        throw new DriverError({ message: 'The key no longer exists.', code: 'NOT_FOUND' });
      const optional = (p: Promise<unknown>) => p.catch(() => undefined);
      const [ttl, memory, encoding] = await Promise.all([
        r.call('TTL', key),
        optional(r.call('MEMORY', 'USAGE', key)),
        optional(r.call('OBJECT', 'ENCODING', key)),
      ]);
      return {
        key: q.key,
        type: typeName(type),
        ttl: int(ttl),
        memoryBytes: memory == null ? undefined : int(memory),
        encoding: encoding == null ? undefined : name(encoding),
        ...(await readValue(r, key, type, q.from, q.count)),
      };
    },

    buildChange: (c) => commands(c).map(showCommand),

    async applyChange(s, c) {
      const r = as(s);
      const cmds = commands(c);
      if ((c.kind === 'listSet' || c.kind === 'listRemove') && c.expect !== undefined) {
        // Positions shift when others push or pop.
        const now = (await r.call('LINDEX', toArg(c.key), String(c.index))) as Buffer | null;
        if (!now || JSON.stringify(toText(now)) !== JSON.stringify(c.expect))
          throw new DriverError({
            message: 'The list was changed by someone else. Reload it and try again.',
            code: 'ROW_CONFLICT',
          });
      }
      if (cmds.length === 1) {
        const reply = await r.call(...cmds[0]!);
        if (c.kind === 'rename' && int(reply) === 0)
          throw new DriverError({
            message: 'A key with that name already exists.',
            code: 'EXISTS',
          });
        return;
      }
      // Both commands or neither: the pair runs in one transaction block.
      const multi = r.client.multi();
      for (const [cmd, ...rest] of cmds) multi.call(String(cmd), ...rest);
      const results = (await multi.exec()) ?? [];
      const failed = results.find(([err]) => err)?.[0];
      if (failed) throw new DriverError({ message: failed.message, code: 'ERR' });
    },

    inspect,

    redact(line) {
      const args = parseCommand(line).map(String);
      const [cmd = '', sub = ''] = args.map((a) => a.toLowerCase());
      const secret =
        (cmd === 'config' && sub === 'set' && args.some((a) => SECRET_SETTING.test(a))) ||
        (cmd === 'acl' && sub === 'setuser') ||
        (cmd === 'migrate' && args.some((a) => /^auth2?$/i.test(a)));
      return secret ? `${args.slice(0, 3).join(' ')} ••••••` : line;
    },

    async command(s, line) {
      const args = parseCommand(line);
      const started = performance.now();
      const done = () => performance.now() - started;
      try {
        const reply = await as(s).call(...args);
        if (/^config$/i.test(String(args[0])) && /^get$/i.test(String(args[1]))) maskSecrets(reply);
        // Status replies arrive as bytes too; redis-cli prints them without quotes.
        const status = Buffer.isBuffer(reply) && /^(OK|PONG)$/.test(reply.toString());
        return { text: status ? reply.toString() : showReply(reply), durationMs: done() };
      } catch (err) {
        // An error reply is an answer; a lost connection is not.
        if (
          err instanceof DriverError &&
          err.code &&
          /^[A-Z]{3,}$/.test(err.code) &&
          !err.code.startsWith('E')
        )
          return { text: `(error) ${err.message}`, error: true, durationMs: done() };
        if (err instanceof DriverError && /^ERR\b/.test(err.message))
          return { text: `(error) ${err.message}`, error: true, durationMs: done() };
        throw err;
      }
    },
  };
}

/** CONFIG GET replies name, value, name, value…: never show the server's passwords. */
function maskSecrets(reply: unknown): void {
  if (!Array.isArray(reply)) return;
  for (let i = 0; i + 1 < reply.length; i += 2)
    if (SECRET_SETTING.test(String(reply[i])) && String(reply[i + 1])) reply[i + 1] = '••••••';
}

const typeName = (t: string): RedisType | string => (t === JSON_TYPE ? 'json' : t);
