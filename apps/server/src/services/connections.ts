import { and, asc, eq, inArray, max } from 'drizzle-orm';
import type { ConnectionConfig } from '@dbstudio/drivers';
import { splitStatements } from '@dbstudio/sql-tools';
import {
  ERROR_CODES,
  type ConnectionInputParsed,
  type Engine,
  type PublicConnection,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { connections, type ConnectionRow, type ConnectionSettingsJson } from '../db/schema.js';
import type { SecretBox } from '../security/crypto.js';
import { HttpError } from '../errors.js';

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

export class ConnectionService {
  constructor(
    private readonly db: AppDb,
    private readonly box: SecretBox,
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

  toPublic(row: ConnectionRow): PublicConnection {
    const s = this.decryptSecrets(row);
    const st = row.settings;
    return {
      id: row.id,
      name: row.name,
      engine: row.engine as Engine,
      groupId: row.groupId,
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

  async list(ownerId: string): Promise<ConnectionRow[]> {
    return this.db
      .select()
      .from(connections)
      .where(eq(connections.ownerId, ownerId))
      .orderBy(asc(connections.sortOrder), asc(connections.name));
  }

  async listByIds(ownerId: string, ids: string[]): Promise<ConnectionRow[]> {
    if (!ids.length) return [];
    return this.db
      .select()
      .from(connections)
      .where(and(eq(connections.ownerId, ownerId), inArray(connections.id, ids)));
  }

  async get(ownerId: string, id: string): Promise<ConnectionRow> {
    const [row] = await this.db
      .select()
      .from(connections)
      .where(and(eq(connections.id, id), eq(connections.ownerId, ownerId)))
      .limit(1);
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Connection not found');
    return row;
  }

  async create(
    ownerId: string,
    input: ConnectionInputParsed,
    rawSecrets?: ConnectionSecrets,
  ): Promise<ConnectionRow> {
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
      })
      .returning();
    return row!;
  }

  async update(ownerId: string, id: string, input: ConnectionInputParsed): Promise<ConnectionRow> {
    const current = await this.get(ownerId, id);
    const secrets = mergeSecrets(this.decryptSecrets(current), input);
    const [row] = await this.db
      .update(connections)
      .set({
        groupId: input.groupId === undefined ? current.groupId : input.groupId,
        name: input.name,
        engine: input.engine,
        color: input.color === undefined ? current.color : input.color,
        settings: settingsFromInput(input),
        secrets: this.encryptSecrets(id, secrets),
        savePassword: input.savePassword,
        isProduction: input.isProduction,
        readOnly: input.readOnly,
        updatedAt: new Date(),
      })
      .where(and(eq(connections.id, id), eq(connections.ownerId, ownerId)))
      .returning();
    return row!;
  }

  async duplicate(ownerId: string, id: string): Promise<ConnectionRow> {
    const src = await this.get(ownerId, id);
    const newId = crypto.randomUUID();
    const secrets = this.decryptSecrets(src);
    const [row] = await this.db
      .insert(connections)
      .values({
        ...src,
        id: newId,
        name: `${src.name} (copy)`.slice(0, 100),
        sortOrder: src.sortOrder + 1,
        secrets: this.encryptSecrets(newId, secrets),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return row!;
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.get(ownerId, id);
    await this.db
      .delete(connections)
      .where(and(eq(connections.id, id), eq(connections.ownerId, ownerId)));
  }
}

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
