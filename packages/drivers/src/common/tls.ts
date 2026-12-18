import type { ConnectionOptions } from 'node:tls';
import type { SslConfig } from '../types.js';

/**
 * Map an SslConfig to Node TLS options.
 * - disable: no TLS
 * - prefer / require: TLS without certificate verification (encryption only)
 * - verify-ca: verify the chain against `ca`, skip hostname check
 * - verify-full: verify chain and hostname
 * `servername` is the user-entered host, so SNI and hostname checks still work when the
 * driver connects to a pre-resolved IP (DNS-rebinding protection) or through an SSH tunnel.
 */
export function toTlsOptions(
  ssl: SslConfig | undefined,
  servername?: string,
): ConnectionOptions | undefined {
  if (!ssl || ssl.mode === 'disable') return undefined;
  const opts: ConnectionOptions = {
    ca: ssl.ca || undefined,
    cert: ssl.cert || undefined,
    key: ssl.key || undefined,
    passphrase: ssl.passphrase || undefined,
    rejectUnauthorized: ssl.mode === 'verify-ca' || ssl.mode === 'verify-full',
  };
  if (servername && !/^[\d.:]+$/.test(servername)) opts.servername = servername;
  if (ssl.mode === 'verify-ca') opts.checkServerIdentity = () => undefined;
  return opts;
}
