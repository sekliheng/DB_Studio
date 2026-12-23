/**
 * Entry point of the server inside the desktop app (Electron utility process). The shell passes the
 * configuration in the environment and gets `{ type: 'ready', port, token }` back.
 */
import { loadConfig } from './config.js';
import { startDesktopServer } from './desktop.js';

interface ParentPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (e: { data: unknown }) => void): void;
}

const parent = (process as unknown as { parentPort?: ParentPort }).parentPort;

try {
  const server = await startDesktopServer(loadConfig());
  const purge = setInterval(
    () => void server.app.sessions.purgeExpired().catch(() => undefined),
    3600_000,
  );
  purge.unref();
  parent?.on('message', (e) => {
    if ((e.data as { type?: string })?.type === 'shutdown')
      void server.app.close().finally(() => process.exit(0));
  });
  parent?.postMessage({ type: 'ready', port: server.port, token: server.token });
} catch (err) {
  parent?.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  process.exit(1);
}
