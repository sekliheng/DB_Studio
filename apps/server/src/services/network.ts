import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { eq } from 'drizzle-orm';
import {
  DEFAULT_NETWORK_POLICY,
  ERROR_CODES,
  networkPolicySchema,
  type NetworkPolicy,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { appSettings } from '../db/schema.js';
import { HttpError } from '../errors.js';

const KEY = 'network.policy';

function toBlockList(cidrs: string[]): BlockList {
  const list = new BlockList();
  for (const c of cidrs) {
    const [net, bits] = c.split('/');
    const type = isIP(net!) === 6 ? 'ipv6' : 'ipv4';
    list.addSubnet(net!, Number(bits), type);
  }
  return list;
}

function matches(list: BlockList, ip: string): boolean {
  const type = isIP(ip) === 6 ? 'ipv6' : 'ipv4';
  if (list.check(ip, type)) return true;
  // IPv4-mapped IPv6 (::ffff:169.254.169.254) must not slip past an IPv4 rule.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return mapped ? list.check(mapped[1]!, 'ipv4') : false;
}

/**
 * Admin-controlled allow/block lists for hosts the server connects to (DB hosts, SSH hosts).
 * Hosts are resolved once and the resolved address is what gets connected to, so a DNS answer
 * cannot change between the check and the connect (DNS rebinding).
 */
export class NetworkPolicyService {
  #cache: { policy: NetworkPolicy; allow: BlockList; block: BlockList } | undefined;

  constructor(private readonly db: AppDb) {}

  async get(): Promise<NetworkPolicy> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, KEY)).limit(1);
    if (!row) return DEFAULT_NETWORK_POLICY;
    return networkPolicySchema.parse(JSON.parse(row.value));
  }

  async set(policy: NetworkPolicy): Promise<void> {
    toBlockList(policy.allow); // validates CIDRs (throws on bad input)
    toBlockList(policy.block);
    const value = JSON.stringify(policy);
    await this.db
      .insert(appSettings)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    this.#cache = undefined;
  }

  async #lists() {
    if (!this.#cache) {
      const policy = await this.get();
      this.#cache = { policy, allow: toBlockList(policy.allow), block: toBlockList(policy.block) };
    }
    return this.#cache;
  }

  /** Throws NETWORK_BLOCKED, or returns the address to connect to. */
  async resolveAllowed(host: string): Promise<string> {
    const { policy, allow, block } = await this.#lists();
    let addresses: string[];
    if (isIP(host)) addresses = [host];
    else {
      try {
        addresses = (await lookup(host, { all: true })).map((a) => a.address);
      } catch {
        throw new HttpError(400, ERROR_CODES.DB_ERROR, `Cannot resolve host "${host}"`);
      }
    }
    for (const ip of addresses) {
      if (matches(block, ip)) {
        throw new HttpError(
          403,
          ERROR_CODES.NETWORK_BLOCKED,
          `Connections to ${host} (${ip}) are blocked by the network policy`,
        );
      }
      if (policy.allow.length && !matches(allow, ip)) {
        throw new HttpError(
          403,
          ERROR_CODES.NETWORK_BLOCKED,
          `${host} (${ip}) is not in the allowed network ranges`,
        );
      }
    }
    return addresses[0]!;
  }
}
