import type { Engine } from './engines.js';
import { ENGINE_DEFAULT_PORTS } from './engines.js';
import type { SslMode } from './connections.js';

export interface ParsedConnectionUri {
  engine: Engine;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  database?: string;
  filePath?: string;
  sslMode?: SslMode;
  engineOptions?: Record<string, string>;
}

const SCHEMES: Record<string, Engine> = {
  mysql: 'mysql',
  mariadb: 'mariadb',
  postgres: 'postgres',
  postgresql: 'postgres',
  sqlserver: 'mssql',
  mssql: 'mssql',
  oracle: 'oracle',
  sqlite: 'sqlite',
  mongodb: 'mongodb',
  'mongodb+srv': 'mongodb',
  redis: 'redis',
  rediss: 'redis',
};

const SSL_MODES: Record<string, SslMode> = {
  disable: 'disable',
  prefer: 'prefer',
  allow: 'prefer',
  require: 'require',
  'verify-ca': 'verify-ca',
  'verify-full': 'verify-full',
  verify_identity: 'verify-full',
  verify_ca: 'verify-ca',
  required: 'require',
  preferred: 'prefer',
  disabled: 'disable',
};

/**
 * Parse a connection URI such as `postgres://user:pw@host:5432/db?sslmode=require`.
 * Throws an Error with a readable message on unsupported input.
 */
export function parseConnectionUri(input: string): ParsedConnectionUri {
  const raw = input.trim();
  const m = /^([a-z+]+):\/\//i.exec(raw);
  if (!m) throw new Error('Not a connection URI (expected scheme://…)');
  const scheme = m[1]!.toLowerCase();
  const engine = SCHEMES[scheme];
  if (!engine) throw new Error(`Unsupported scheme "${scheme}"`);

  if (engine === 'sqlite') {
    const path = decodeURIComponent(raw.slice(m[0].length));
    return { engine, filePath: path.startsWith('/') ? path : `/${path}` };
  }

  // JDBC-style SQL Server: sqlserver://host:1433;databaseName=x;user=y
  if (engine === 'mssql' && raw.includes(';')) {
    const [hostPart, ...props] = raw.slice(m[0].length).split(';');
    const [host, port] = hostPart!.split(':');
    const kv = Object.fromEntries(
      props.filter(Boolean).map((p) => {
        const i = p.indexOf('=');
        return [p.slice(0, i).toLowerCase(), p.slice(i + 1)];
      }),
    );
    return {
      engine,
      host: host || undefined,
      port: port ? Number(port) : (ENGINE_DEFAULT_PORTS.mssql ?? undefined),
      username: kv.user ?? kv.username,
      password: kv.password,
      database: kv.databasename ?? kv.database,
      sslMode: kv.encrypt === 'true' ? 'require' : undefined,
    };
  }

  let url: URL;
  try {
    // URL only parses userinfo/host for special or generic schemes; normalize to http.
    url = new URL(`http://${raw.slice(m[0].length)}`);
  } catch {
    throw new Error('Could not parse the URI');
  }
  const out: ParsedConnectionUri = { engine };
  if (url.hostname) out.host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  out.port = url.port ? Number(url.port) : (ENGINE_DEFAULT_PORTS[engine] ?? undefined);
  if (scheme === 'mongodb+srv') delete out.port;
  if (url.username) out.username = decodeURIComponent(url.username);
  if (url.password) out.password = decodeURIComponent(url.password);
  const path = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (path) out.database = path;

  const options: Record<string, string> = {};
  for (const [k, v] of url.searchParams) {
    const key = k.toLowerCase();
    if (key === 'sslmode' || key === 'ssl-mode') out.sslMode = SSL_MODES[v.toLowerCase()];
    else if ((key === 'ssl' || key === 'tls') && v === 'true') out.sslMode = 'require';
    else options[k] = v;
  }
  if (scheme === 'rediss') out.sslMode = 'require';
  if (scheme === 'mongodb+srv') options.srv = 'true';
  if (Object.keys(options).length) out.engineOptions = options;
  return out;
}
