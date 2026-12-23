import {
  ENGINE_DEFAULT_PORTS,
  type ConnectionInput,
  type Engine,
  type ParsedConnectionUri,
  type PublicConnection,
  type SslMode,
} from '@dbstudio/shared';

/**
 * A secret field in the form. `saved` = the server holds a value. Untouched saved secrets are
 * sent as `undefined` (keep), cleared ones as `null`, typed ones as the new string.
 */
export interface SecretState {
  value: string;
  saved: boolean;
  cleared: boolean;
}

const secret = (saved = false): SecretState => ({ value: '', saved, cleared: false });

export interface ConnectionForm {
  name: string;
  engine: Engine;
  groupId: string | null;
  color: string | null;
  host: string;
  port: string;
  username: string;
  password: SecretState;
  savePassword: boolean;
  database: string;
  filePath: string;
  /** SQLite: create the database file when it does not exist. */
  createIfMissing: boolean;
  /** Engine extras kept as loaded (e.g. from a pasted URI). */
  engineOptions: Record<string, string | number | boolean>;
  isProduction: boolean;
  readOnly: boolean;
  auditEnabled: boolean;
  connectTimeoutSec: string;
  queryTimeoutSec: string;
  keepAliveSec: string;
  encoding: string;
  initSql: string;
  sslMode: SslMode;
  sslCa: SecretState;
  sslCert: SecretState;
  sslKey: SecretState;
  sslPassphrase: SecretState;
  sshEnabled: boolean;
  sshHost: string;
  sshPort: string;
  sshUser: string;
  sshAuth: 'password' | 'key';
  sshPassword: SecretState;
  sshKey: SecretState;
  sshPassphrase: SecretState;
}

export function emptyForm(engine: Engine): ConnectionForm {
  return {
    name: '',
    engine,
    groupId: null,
    color: null,
    host: engine === 'sqlite' ? '' : 'localhost',
    port: String(ENGINE_DEFAULT_PORTS[engine] ?? ''),
    username: '',
    password: secret(),
    savePassword: true,
    database: '',
    filePath: '',
    createIfMissing: false,
    engineOptions: {},
    isProduction: false,
    readOnly: false,
    auditEnabled: false,
    connectTimeoutSec: '10',
    queryTimeoutSec: '',
    keepAliveSec: '30',
    encoding: '',
    initSql: '',
    sslMode: 'disable',
    sslCa: secret(),
    sslCert: secret(),
    sslKey: secret(),
    sslPassphrase: secret(),
    sshEnabled: false,
    sshHost: '',
    sshPort: '22',
    sshUser: '',
    sshAuth: 'password',
    sshPassword: secret(),
    sshKey: secret(),
    sshPassphrase: secret(),
  };
}

const sec = (ms?: number) => (ms == null ? '' : String(Math.round(ms / 1000)));

export function formFromConnection(c: PublicConnection): ConnectionForm {
  return {
    ...emptyForm(c.engine),
    name: c.name,
    groupId: c.groupId,
    color: c.color,
    host: c.host ?? '',
    port: c.port != null ? String(c.port) : '',
    username: c.username ?? '',
    password: secret(c.hasPassword),
    savePassword: c.savePassword,
    database: c.database ?? '',
    filePath: c.filePath ?? '',
    createIfMissing: c.advanced.engineOptions?.createIfMissing === true,
    engineOptions: c.advanced.engineOptions ?? {},
    isProduction: c.isProduction,
    readOnly: c.readOnly,
    auditEnabled: c.auditEnabled,
    connectTimeoutSec: sec(c.advanced.connectTimeoutMs),
    queryTimeoutSec: sec(c.advanced.queryTimeoutMs),
    keepAliveSec: sec(c.advanced.keepAliveIntervalMs),
    encoding: c.advanced.encoding ?? '',
    initSql: c.advanced.initSql ?? '',
    sslMode: c.ssl.mode,
    sslCa: secret(c.ssl.hasCa),
    sslCert: secret(c.ssl.hasCert),
    sslKey: secret(c.ssl.hasKey),
    sslPassphrase: secret(c.ssl.hasPassphrase),
    sshEnabled: c.ssh.enabled,
    sshHost: c.ssh.host ?? '',
    sshPort: String(c.ssh.port),
    sshUser: c.ssh.username ?? '',
    sshAuth: c.ssh.authType,
    sshPassword: secret(c.ssh.hasPassword),
    sshKey: secret(c.ssh.hasPrivateKey),
    sshPassphrase: secret(c.ssh.hasPassphrase),
  };
}

function secretOut(s: SecretState): string | null | undefined {
  if (s.value) return s.value;
  if (s.cleared) return null;
  return undefined;
}

const ms = (v: string) => (v.trim() === '' ? undefined : Math.round(Number(v) * 1000));
const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

function engineOptionsOut(f: ConnectionForm) {
  const { createIfMissing: _, ...rest } = f.engineOptions;
  const out =
    f.engine === 'sqlite' && f.createIfMissing ? { ...rest, createIfMissing: true } : rest;
  return Object.keys(out).length ? out : undefined;
}

export function formToInput(f: ConnectionForm): ConnectionInput {
  return {
    name: f.name.trim() || f.host || f.engine,
    engine: f.engine,
    groupId: f.groupId,
    color: f.color,
    host: f.host.trim() || undefined,
    port: num(f.port),
    username: f.username || undefined,
    password: secretOut(f.password),
    savePassword: f.savePassword,
    database: f.database.trim() || undefined,
    filePath: f.filePath.trim() || undefined,
    isProduction: f.isProduction,
    readOnly: f.readOnly,
    auditEnabled: f.auditEnabled,
    advanced: {
      connectTimeoutMs: ms(f.connectTimeoutSec),
      queryTimeoutMs: ms(f.queryTimeoutSec),
      keepAliveIntervalMs: ms(f.keepAliveSec),
      encoding: f.encoding.trim() || undefined,
      initSql: f.initSql.trim() || undefined,
      engineOptions: engineOptionsOut(f),
    },
    ssl: {
      mode: f.sslMode,
      ca: secretOut(f.sslCa),
      cert: secretOut(f.sslCert),
      key: secretOut(f.sslKey),
      passphrase: secretOut(f.sslPassphrase),
    },
    ssh: {
      enabled: f.sshEnabled,
      host: f.sshHost.trim() || undefined,
      port: num(f.sshPort) ?? 22,
      username: f.sshUser || undefined,
      authType: f.sshAuth,
      password: f.sshAuth === 'password' ? secretOut(f.sshPassword) : undefined,
      privateKey: f.sshAuth === 'key' ? secretOut(f.sshKey) : undefined,
      passphrase: f.sshAuth === 'key' ? secretOut(f.sshPassphrase) : undefined,
    },
  };
}

export function applyUri(f: ConnectionForm, uri: ParsedConnectionUri): ConnectionForm {
  return {
    ...f,
    engine: uri.engine,
    engineOptions: uri.engineOptions ?? f.engineOptions,
    host: uri.host ?? f.host,
    port: uri.port != null ? String(uri.port) : f.port,
    username: uri.username ?? f.username,
    password: uri.password ? { value: uri.password, saved: false, cleared: false } : f.password,
    database: uri.database ?? f.database,
    filePath: uri.filePath ?? f.filePath,
    sslMode: uri.sslMode ?? f.sslMode,
    name: f.name || uri.host || uri.engine,
  };
}
