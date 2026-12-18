import { useEffect, useState } from 'react';

export type SocketStatus = 'connecting' | 'open' | 'closed';

/**
 * Keeps one authenticated WebSocket to the server and reconnects with backoff.
 * Phase 2 grows this into the query channel (execute, stream rows, cancel).
 */
export function useServerSocket(enabled: boolean): SocketStatus {
  const [status, setStatus] = useState<SocketStatus>('connecting');

  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      setStatus('connecting');
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        retry = 0;
        setStatus('open');
      };
      ws.onclose = () => {
        setStatus('closed');
        if (stopped) return;
        timer = setTimeout(connect, Math.min(30_000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [enabled]);

  return status;
}
