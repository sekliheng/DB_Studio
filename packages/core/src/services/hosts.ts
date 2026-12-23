import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ERROR_CODES } from '@treedb/shared';
import { HttpError } from '../errors.js';

/**
 * Checks the hosts the app connects to (DB hosts, SSH hosts, SMTP, webhooks, AI endpoints) so an
 * unknown name gets a readable error. The name itself is what gets connected to: Node then tries
 * every address it resolves to, so `localhost` reaches a server listening on 127.0.0.1 or ::1.
 * The desktop app connects wherever its user asks: there is no allow/block policy (that protected
 * a shared server, D66).
 */
export class HostResolver {
  /** Returns the host to connect to. */
  async resolve(host: string): Promise<string> {
    if (isIP(host)) return host;
    try {
      await lookup(host);
      return host;
    } catch {
      throw new HttpError(400, ERROR_CODES.DB_ERROR, `Cannot resolve host "${host}"`);
    }
  }
}
