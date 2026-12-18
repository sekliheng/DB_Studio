import { createServer, type AddressInfo, type Server } from 'node:net';
import { Client } from 'ssh2';
import type { SshTunnelConfig } from '@dbstudio/drivers';
import { ERROR_CODES } from '@dbstudio/shared';
import { HttpError } from '../errors.js';

export interface Tunnel {
  localPort: number;
  close(): Promise<void>;
}

/**
 * Open an SSH connection and a local TCP listener on 127.0.0.1:<random> that forwards to
 * dstHost:dstPort through the SSH server. `sshAddress` is the policy-checked address.
 */
export async function openTunnel(
  ssh: SshTunnelConfig,
  sshAddress: string,
  dstHost: string,
  dstPort: number,
  timeoutMs = 15_000,
): Promise<Tunnel> {
  const client = new Client();
  await new Promise<void>((resolve, reject) => {
    client
      .once('ready', () => resolve())
      .once('error', (err) =>
        reject(new HttpError(400, ERROR_CODES.DB_ERROR, `SSH: ${err.message}`)),
      )
      .connect({
        host: sshAddress,
        port: ssh.port,
        username: ssh.username,
        readyTimeout: timeoutMs,
        keepaliveInterval: 15_000,
        ...(ssh.auth.type === 'password'
          ? { password: ssh.auth.password, tryKeyboard: false }
          : { privateKey: ssh.auth.privateKey, passphrase: ssh.auth.passphrase }),
      });
  });

  const server: Server = createServer((sock) => {
    client.forwardOut('127.0.0.1', sock.remotePort ?? 0, dstHost, dstPort, (err, stream) => {
      if (err) {
        sock.destroy(err);
        return;
      }
      sock.pipe(stream).pipe(sock);
      stream.on('error', () => sock.destroy());
      sock.on('error', () => stream.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  client.on('close', () => server.close());

  return {
    localPort: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      client.end();
    },
  };
}
