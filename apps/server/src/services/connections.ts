import { and, asc, eq, inArray, max, ne, or } from 'drizzle-orm';
import type { ConnectionConfig } from '@dbstudio/drivers';
import { splitStatements } from '@dbstudio/sql-tools';
import {
  ERROR_CODES,
  SHARE_LEVELS,
  type ConnectionAccess,
  type ShareLevel,
  type ConnectionInputParsed,
  type Engine,
  type PublicConnection,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import {
  connectionShares,
  connections,
  savedQueries,
  users,
  type ConnectionRow,
  type ConnectionSettingsJson,
} from '../db/schema.js';
import type { ProjectService } from './projects.js';
import type { SecretBox } from '../security/crypto.js';
import { HttpError } from '../errors.js';

/**
 * A connection as one user sees it. For a `view` share `readOnly` is always true, so every check
 * and every session that honours the flag enforces the share too.
 */
export type AccessibleConnection = ConnectionRow & {
  access: ConnectionAccess;
  ownerName: string | null;
};

export interface ConnectionSecrets {
  password?: string;
  ssl?: { ca?: string; cert?: string; key?: string; passphrase?: string };
  ssh?: { password?: string; privateKey?: string; passphrase?: string };
}

/** Apply write-request secret semantics: undefined keeps, null clears, string sets. */
function mergeSecret(
  current: string | undefined,
  next: string | null | undefined,
): string | undefined {
  if (next === undefined) return current;
  if (next === null || next === '') return undefined;
  return next;
}

export function mergeSecrets(
  current: ConnectionSecrets,
  input: ConnectionInputParsed,
): ConnectionSecrets {
  const out: ConnectionSecrets = {
    password: input.savePassword ? mergeSecret(current.password, input.password) : undefined,
    ssl: {
      ca: mergeSecret(current.ssl?.ca, input.ssl.ca),
      cert: mergeSecret(current.ssl?.cert, input.ssl.cert),
      key: mergeSecret(current.ssl?.key, input.ssl.key),
      passphrase: mergeSecret(current.ssl?.passphrase, input.ssl.passphrase),
    },
    ssh: {
      password: mergeSecret(current.ssh?.password, input.ssh.password),
      privateKey: mergeSecret(current.ssh?.privateKey, input.ssh.privateKey),
      passphrase: mergeSecret(current.ssh?.passphrase, input.ssh.passphrase),
    },
  };
  return JSON.parse(JSON.stringify(out)) as ConnectionSecrets; // drop undefined keys
}

export function settingsFromInput(input: ConnectionInputParsed): ConnectionSettingsJson {
  return {
    host: input.host || undefined,
    port: input.port,
    username: input.username || undefined,
    database: input.database || undefined,
    filePath: input.filePath || undefined,
    advanced: input.advanced,
    ssl: { mode: input.ssl.mode },
    ssh: {
      enabled: input.ssh.enabled,
      host: input.ssh.host || undefined,
      port: input.ssh.port,
      username: input.ssh.username || undefined,
      authType: input.ssh.authType,
    },
  };
}

/** Everything that decides where, and as whom, the stored secrets are sent. */
function endpointOf(engine: string, s: ConnectionSettingsJson): string {
  const advanced = s.advanced as { engineOptions?: Record<string, unknown> };
  const options = Object.entries(advanced.engineOptions ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const ssh = s.ssh.enabled ? [s.ssh.host, s.ssh.port, s.ssh.username, s.ssh.authType] : null;
  return JSON.stringify([
    engine,
    s.host ?? null,
    s.port ?? null,
    s.username ?? null,
    s.filePath ?? null,
    s.ssl.mode,
    ssh,
    options,
  ]);
}

/**
 * Someone a connection is shared with may use its secrets but must not learn them. Pointing the
 * connection at another server would send them there, so then they have to be entered again.
 */
export function assertSecretsStay(
  current: AccessibleConnection,
  stored: ConnectionSecrets,
  input: ConnectionInputParsed,
): void {
  if (current.access === 'owner') return;
  if (
    endpointOf(current.engine, current.settings) ===
    endpointOf(input.engine, settingsFromInput(input))
  )
    return;
  const kept = mergeSecrets(stored, { ...input, savePassword: true });
  const given = mergeSecrets({}, { ...input, savePassword: true });
  if (JSON.stringify(kept) !== JSON.stringify(given))
    throw new HttpError(
      400,
      ERROR_CODES.VALIDATION,
      'This connection is shared with you. To change its server, sign-in or tunnel, enter (or clear) its passwords, keys and certificates again.',
    );
}

export class ConnectionService {
  constructor(
    private readonly db: AppDb,
    private readonly box: SecretBox,
    private readonly projects: ProjectService,
  ) {}

  decryptSecrets(row: Pick<ConnectionRow, 'id' | 'secrets'>): ConnectionSecrets {
    if (!row.secrets) return {};
    return JSON.parse(this.box.decrypt(row.secrets, row.id)) as ConnectionSecrets;
  }

  encryptSecrets(id: string, secrets: ConnectionSecrets): string | null {
    const empty =
      !secrets.password &&
      !Object.values(secrets.ssl ?? {}).some(Boolean) &&
      !Object.values(secrets.ssh ?? {}).some(Boolean);
    return empty ? null : this.box.encrypt(JSON.stringify(secrets), id);
  }

  toPublic(row: AccessibleConnection): PublicConnection {
    const s = this.decryptSecrets(row);
    const st = row.settings;
    return {
      id: row.id,
      name: row.name,
      engine: row.engine as Engine,
      // Groups belong to the owner.
      groupId: row.access === 'owner' ? row.groupId : null,
      color: row.color,
      sortOrder: row.sortOrder,
      host: st.host,
      port: st.port,
      username: st.username,
      database: st.database,
      filePath: st.filePath,
      savePassword: row.savePassword,
      hasPassword: Boolean(s.password),
      isProduction: row.isProduction,
      readOnly: row.readOnly,
      auditEnabled: row.auditEnabled,
      access: row.access,
      ownerName: row.ownerName,
      advanced: st.advanced,
      ssl: {
        mode: st.ssl.mode as PublicConnection['ssl']['mode'],
        hasCa: Boolean(s.ssl?.ca),
        hasCert: Boolean(s.ssl?.cert),
        hasKey: Boolean(s.ssl?.key),
        hasPassphrase: Boolean(s.ssl?.passphrase),
      },
      ssh: {
        ...st.ssh,
        hasPassword: Boolean(s.ssh?.password),
        hasPrivateKey: Boolean(s.ssh?.privateKey),
        hasPassphrase: Boolean(s.ssh?.passphrase),
      },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async list(ownerId: string): Promise<AccessibleConnection[]> {
    const rows = await this.db
      .select()
      .from(connections)
      .where(eq(connections.ownerId, ownerId))
      .orderBy(asc(connections.sortOrder), asc(connections.name));
    return rows.map(owned);
  }

  /** Connections of other people shared with this user, directly or through a project. */
  async listShared(userId: string, id?: string): Promise<AccessibleConnection[]> {
    const rows = await this.db
      .select({ conn: connections, level: connectionShares.level, ownerName: users.displayName })
      .from(connectionShares)
      .innerJoin(connections, eq(connectionShares.connectionId, connections.id))
      .innerJoin(users, eq(connections.ownerId, users.id))
      .where(
        and(
          id ? eq(connectionShares.connectionId, id) : undefined,
          or(
            eq(connectionShares.userId, userId),
            inArray(connectionShares.projectId, this.projects.ids(userId)),
          ),
        ),
      )
      .orderBy(asc(connections.name));
    const best = new Map<string, (typeof rows)[number]>();
    const rank = (level: string) => SHARE_LEVELS.indexOf(level as ShareLevel);
    for (const r of rows) {
      if (r.conn.ownerId === userId) continue;
      const seen = best.get(r.conn.id);
      if (!seen || rank(r.level) > rank(seen.level)) best.set(r.conn.id, r);
    }
    return [...best.values()].map((r) => ({
      ...r.conn,
      readOnly: r.conn.readOnly || r.level === 'view',
      access: r.level as ShareLevel,
      ownerName: r.ownerName,
    }));
  }

  async listByIds(ownerId: string, ids: string[]): Promise<AccessibleConnection[]> {
    if (!ids.length) return [];
    const rows = await this.db
      .select()
      .from(connections)
      .where(and(eq(connections.ownerId, ownerId), inArray(connections.id, ids)));
    return rows.map(owned);
  }

  /** The connection as `userId` may use it: their own, or shared with them. */
  async get(userId: string, id: string): Promise<AccessibleConnection> {
    const [row] = await this.db
      .select()
      .from(connections)
      .where(and(eq(connections.id, id), eq(connections.ownerId, userId)))
      .limit(1);
    if (row) return owned(row);
    const [shared] = await this.listShared(userId, id);
    if (!shared) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Connection not found');
    return shared;
  }

  /** For what only the owner may do: share, delete. */
  async getOwned(userId: string, id: string): Promise<AccessibleConnection> {
    const row = await this.get(userId, id);
    if (row.access !== 'owner')
      throw new HttpError(
        403,
        ERROR_CODES.FORBIDDEN,
        'Only the owner of the connection can do this',
      );
    return row;
  }

  async getEditable(userId: string, id: string): Promise<AccessibleConnection> {
    const row = await this.get(userId, id);
    if (row.access !== 'owner' && row.access !== 'edit')
      throw new HttpError(
        403,
        ERROR_CODES.FORBIDDEN,
        'This connection is shared with you to use, not to edit',
      );
    return row;
  }

  async create(
    ownerId: string,
    input: ConnectionInputParsed,
    rawSecrets?: ConnectionSecrets,
  ): Promise<AccessibleConnection> {
    const id = crypto.randomUUID();
    const secrets = rawSecrets ?? mergeSecrets({}, input);
    const [{ maxOrder } = { maxOrder: 0 }] = await this.db
      .select({ maxOrder: max(connections.sortOrder) })
      .from(connections)
      .where(eq(connections.ownerId, ownerId));
    const [row] = await this.db
      .insert(connections)
      .values({
        id,
        ownerId,
        groupId: input.groupId ?? null,
        name: input.name,
        engine: input.engine,
        color: input.color ?? null,
        sortOrder: (maxOrder ?? 0) + 1,
        settings: settingsFromInput(input),
        secrets: this.encryptSecrets(id, secrets),
        savePassword: input.savePassword,
        isProduction: input.isProduction,
        readOnly: input.readOnly,
        auditEnabled: input.auditEnabled ?? false,
      })
      .returning();
    return owned(row!);
  }

  async update(
    userId: string,
    id: string,
    input: ConnectionInputParsed,
  ): Promise<AccessibleConnection> {
    const current = await this.getEditable(userId, id);
    const mine = current.access === 'owner';
    const stored = this.decryptSecrets(current);
    assertSecretsStay(current, stored, input);
    const secrets = mergeSecrets(stored, input);
    const [row] = await this.db
      .update(connections)
      .set({
        groupId: input.groupId === undefined || !mine ? current.groupId : input.groupId,
        name: input.name,
        engine: input.engine,
        color: input.color === undefined ? current.color : input.color,
        settings: settingsFromInput(input),
        secrets: this.encryptSecrets(id, secrets),
        savePassword: input.savePassword,
        isProduction: input.isProduction,
        readOnly: input.readOnly,
        // The audit log also watches the people the connection is shared with.
        auditEnabled: mine ? (input.auditEnabled ?? current.auditEnabled) : current.auditEnabled,
        updatedAt: new Date(),
      })
      .where(eq(connections.id, id))
      .returning();
    return { ...row!, access: current.access, ownerName: current.ownerName };
  }

  async duplicate(userId: string, id: string): Promise<AccessibleConnection> {
    const { access, ownerName: _, ...src } = await this.get(userId, id);
    const mine = access === 'owner';
    const newId = crypto.randomUUID();
    // A copy of someone else's connection starts without their secrets.
    const secrets = mine ? this.decryptSecrets(src) : {};
    const [row] = await this.db
      .insert(connections)
      .values({
        ...src,
        id: newId,
        ownerId: userId,
        groupId: mine ? src.groupId : null,
        auditEnabled: mine && src.auditEnabled,
        name: `${src.name} (copy)`.slice(0, 100),
        sortOrder: src.sortOrder + 1,
        secrets: this.encryptSecrets(newId, secrets),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return owned(row!);
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.getOwned(ownerId, id);
    // Queries other people saved on this connection are theirs: keep them, unassigned.
    await this.db
      .update(savedQueries)
      .set({ connectionId: null })
      .where(and(eq(savedQueries.connectionId, id), ne(savedQueries.ownerId, ownerId)));
    await this.db
      .delete(connections)
      .where(and(eq(connections.id, id), eq(connections.ownerId, ownerId)));
  }
}

const owned = (row: ConnectionRow): AccessibleConnection => ({
  ...row,
  access: 'owner',
  ownerName: null,
});

/** Build the driver config. `password` overrides (for connections that don't save it). */
export function toDriverConfig(
  engine: Engine,
  settings: ConnectionSettingsJson,
  secrets: ConnectionSecrets,
  flags: { readOnly: boolean; password?: string },
): ConnectionConfig {
  const adv = settings.advanced as {
    connectTimeoutMs?: number;
    queryTimeoutMs?: number;
    keepAliveIntervalMs?: number;
    encoding?: string;
    initSql?: string;
    engineOptions?: Record<string, string | number | boolean>;
  };
  return {
    engine,
    host: settings.host,
    port: settings.port,
    user: settings.username,
    password: flags.password ?? secrets.password,
    database: settings.database,
    filePath: settings.filePath,
    connectTimeoutMs: adv.connectTimeoutMs,
    queryTimeoutMs: adv.queryTimeoutMs,
    keepAliveIntervalMs: adv.keepAliveIntervalMs,
    encoding: adv.encoding,
    initSql: adv.initSql
      ? splitStatements(
          adv.initSql,
          engine === 'mongodb' || engine === 'redis' ? undefined : engine,
        ).map((s) => s.sql)
      : undefined,
    readOnly: flags.readOnly,
    options: adv.engineOptions,
    ssl:
      settings.ssl.mode === 'disable'
        ? undefined
        : { mode: settings.ssl.mode as 'require', ...secrets.ssl },
    ssh: settings.ssh.enabled
      ? {
          host: settings.ssh.host ?? '',
          port: settings.ssh.port,
          username: settings.ssh.username ?? '',
          auth:
            settings.ssh.authType === 'key'
              ? {
                  type: 'key',
                  privateKey: secrets.ssh?.privateKey ?? '',
                  passphrase: secrets.ssh?.passphrase,
                }
              : { type: 'password', password: secrets.ssh?.password ?? '' },
        }
      : undefined,
  };
}
