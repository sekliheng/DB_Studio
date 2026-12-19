import { isIP } from 'node:net';
import type { FastifyBaseLogger } from 'fastify';
import {
  getDriver,
  isConnectionLost,
  type ConnectionConfig,
  type DatabaseDriver,
  type DriverSession,
} from '@dbstudio/drivers';
import { ERROR_CODES, type Engine } from '@dbstudio/shared';
import { HttpError } from '../errors.js';
import { toDriverConfig, type ConnectionService } from './connections.js';
import type { NetworkPolicyService } from './network.js';
import type { SqliteFilePolicy } from './sqlite-files.js';
import { openTunnel, type Tunnel } from './tunnels.js';

export interface OpenedSession {
  session: DriverSession;
  driver: DatabaseDriver;
  tunnel?: Tunnel;
}

export interface ConnectPolicy {
  network: NetworkPolicyService;
  sqliteFiles: SqliteFilePolicy;
}

/**
 * Connect with the network policy applied: the DB host (or SSH host) is resolved and checked,
 * and the driver connects to the checked address, with the original name kept for TLS (SNI).
 * SQLite files are checked against the allowed folders instead.
 */
export async function connectWithPolicy(
  policy: ConnectPolicy,
  config: ConnectionConfig,
): Promise<OpenedSession> {
  const { network } = policy;
  const driver = getDriver(config.engine);
  let tunnel: Tunnel | undefined;
  let runtime: ConnectionConfig;
  if (config.engine === 'sqlite') {
    runtime = {
      ...config,
      filePath: policy.sqliteFiles.check(config.filePath, config.options?.createIfMissing === true),
    };
  } else {
    const host = config.host || '127.0.0.1';
    const port = config.port ?? 0;
    if (config.ssh) {
      const sshAddress = await network.resolveAllowed(config.ssh.host);
      // The DB host is resolved by the SSH server; still refuse blocked literal IPs.
      if (isIP(host)) await network.resolveAllowed(host);
      tunnel = await openTunnel(config.ssh, sshAddress, host, port, config.connectTimeoutMs);
      runtime = {
        ...config,
        host: '127.0.0.1',
        port: tunnel.localPort,
        options: { ...config.options, servername: host },
      };
    } else {
      const address = await network.resolveAllowed(host);
      runtime = { ...config, host: address, options: { ...config.options, servername: host } };
    }
  }
  try {
    const session = await driver.connect(runtime);
    return { session, driver, tunnel };
  } catch (err) {
    await tunnel?.close();
    throw err;
  }
}

interface Entry extends OpenedSession {
  key: string;
  userId: string;
  connectionId: string;
  lastUsed: number;
  busy: number;
}

export interface AcquireOptions {
  /** 'meta' for browsing; a tab id for a dedicated query session. */
  sessionKey?: string;
  database?: string;
}

export class SessionPool {
  readonly #entries = new Map<string, Entry>();
  readonly #opening = new Map<string, Promise<Entry>>();
  readonly #passwords = new Map<string, string>();
  readonly #timer: NodeJS.Timeout;

  constructor(
    private readonly deps: {
      connections: ConnectionService;
      network: NetworkPolicyService;
      sqliteFiles: SqliteFilePolicy;
      log: FastifyBaseLogger;
    },
    private readonly opts: { idleMs: number } = { idleMs: 10 * 60_000 },
  ) {
    this.#timer = setInterval(() => void this.reap(), 30_000);
    this.#timer.unref();
  }

  rememberPassword(userId: string, connectionId: string, password: string): void {
    this.#passwords.set(`${userId}|${connectionId}`, password);
  }

  /** Open (or reuse) a session. Engines with database-scoped sessions get one per database. */
  async acquire(userId: string, connectionId: string, opts: AcquireOptions = {}): Promise<Entry> {
    const row = await this.deps.connections.get(userId, connectionId);
    const driver = getDriver(row.engine as Engine);
    const dbPart = driver.capabilities.databaseScopedSessions
      ? (opts.database ?? row.settings.database ?? '')
      : '';
    // The mode is part of the key: after a share is lowered to `view`, no writable session is reused.
    const key = `${userId}|${connectionId}|${opts.sessionKey ?? 'meta'}|${dbPart}|${row.readOnly ? 'ro' : 'rw'}`;
    const existing = this.#entries.get(key);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing;
    }
    const pending = this.#opening.get(key);
    if (pending) return pending;

    const open = (async () => {
      const secrets = this.deps.connections.decryptSecrets(row);
      const password = row.savePassword
        ? undefined
        : this.#passwords.get(`${userId}|${connectionId}`);
      if (!row.savePassword && password === undefined) {
        throw new HttpError(
          401,
          ERROR_CODES.PASSWORD_REQUIRED,
          'Enter the password for this connection',
        );
      }
      const config = toDriverConfig(row.engine as Engine, row.settings, secrets, {
        readOnly: row.readOnly,
        password,
      });
      if (dbPart) config.database = dbPart;
      const opened = await connectWithPolicy(this.deps, config);
      const entry: Entry = { ...opened, key, userId, connectionId, lastUsed: Date.now(), busy: 0 };
      this.#entries.set(key, entry);
      return entry;
    })();
    this.#opening.set(key, open);
    try {
      return await open;
    } finally {
      this.#opening.delete(key);
    }
  }

  /** Run `fn` on a pooled session; on a dropped connection, reconnect once and retry. */
  async run<T>(
    userId: string,
    connectionId: string,
    opts: AcquireOptions,
    fn: (session: DriverSession, driver: DatabaseDriver) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const entry = await this.acquire(userId, connectionId, opts);
      entry.busy++;
      try {
        return await fn(entry.session, entry.driver);
      } catch (err) {
        if (attempt === 0 && isConnectionLost(err) && !entry.session.inTransaction) {
          this.deps.log.warn({ connectionId }, 'pooled session lost; reconnecting');
          await this.#close(entry);
          continue;
        }
        throw err;
      } finally {
        entry.busy--;
        entry.lastUsed = Date.now();
      }
    }
  }

  /** Close every session of a connection (after edit/delete, or "Close connection"). */
  async closeConnection(connectionId: string, userId?: string): Promise<void> {
    const victims = [...this.#entries.values()].filter(
      (e) => e.connectionId === connectionId && (!userId || e.userId === userId),
    );
    await Promise.all(victims.map((e) => this.#close(e)));
    for (const k of [...this.#passwords.keys()]) {
      if (k.endsWith(`|${connectionId}`) && (!userId || k.startsWith(`${userId}|`)))
        this.#passwords.delete(k);
    }
  }

  /** Close one editor tab's session (rolls back an open transaction). */
  async closeSession(userId: string, connectionId: string, sessionKey: string): Promise<void> {
    const victims = [...this.#entries.values()].filter(
      (e) =>
        e.userId === userId &&
        e.connectionId === connectionId &&
        e.key.split('|')[2] === sessionKey,
    );
    await Promise.all(victims.map((e) => this.#close(e)));
  }

  isOpen(userId: string, connectionId: string): boolean {
    return [...this.#entries.values()].some(
      (e) => e.userId === userId && e.connectionId === connectionId,
    );
  }

  async reap(): Promise<void> {
    const now = Date.now();
    for (const e of [...this.#entries.values()]) {
      // An abandoned open transaction is rolled back after a longer grace period.
      const limit = e.session.inTransaction ? this.opts.idleMs * 6 : this.opts.idleMs;
      if (e.busy === 0 && now - e.lastUsed > limit) await this.#close(e);
    }
  }

  async closeAll(): Promise<void> {
    clearInterval(this.#timer);
    await Promise.all([...this.#entries.values()].map((e) => this.#close(e)));
    this.#passwords.clear();
  }

  get size(): number {
    return this.#entries.size;
  }

  async #close(e: Entry): Promise<void> {
    this.#entries.delete(e.key);
    await e.session.close().catch(() => undefined);
    await e.tunnel?.close().catch(() => undefined);
  }
}
