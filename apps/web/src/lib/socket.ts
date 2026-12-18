import { useEffect, useSyncExternalStore } from 'react';
import type { ClientMessage, ServerMessage } from '@dbstudio/shared';

export type SocketStatus = 'connecting' | 'open' | 'closed';
type Listener = (msg: ServerMessage) => void;

/**
 * One authenticated WebSocket per browser tab, shared by every feature. Reconnects with backoff.
 * Query runs are tied to the socket: if it drops, the server cancels them.
 */
class ServerSocket {
  status: SocketStatus = 'closed';
  #ws: WebSocket | null = null;
  #retry = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #users = 0;
  readonly #listeners = new Set<Listener>();
  readonly #statusListeners = new Set<() => void>();

  start(): void {
    if (this.#users++ === 0) this.#connect();
  }

  stop(): void {
    if (--this.#users > 0) return;
    clearTimeout(this.#timer);
    const ws = this.#ws;
    this.#ws = null;
    ws?.close();
    this.#setStatus('closed');
  }

  send(msg: ClientMessage): boolean {
    if (this.#ws?.readyState !== WebSocket.OPEN) return false;
    this.#ws.send(JSON.stringify(msg));
    return true;
  }

  subscribe(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  onStatus = (fn: () => void): (() => void) => {
    this.#statusListeners.add(fn);
    return () => this.#statusListeners.delete(fn);
  };

  #setStatus(s: SocketStatus) {
    this.status = s;
    for (const fn of this.#statusListeners) fn();
  }

  #connect() {
    this.#setStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.#ws = ws;
    ws.onopen = () => {
      this.#retry = 0;
      this.#setStatus('open');
    };
    ws.onmessage = (e) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      for (const fn of this.#listeners) fn(msg);
    };
    ws.onclose = () => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#setStatus('closed');
      if (this.#users > 0)
        this.#timer = setTimeout(() => this.#connect(), Math.min(30_000, 500 * 2 ** this.#retry++));
    };
  }
}

export const serverSocket = new ServerSocket();

export function useServerSocket(enabled: boolean): SocketStatus {
  useEffect(() => {
    if (!enabled) return;
    serverSocket.start();
    return () => serverSocket.stop();
  }, [enabled]);
  return useSyncExternalStore(serverSocket.onStatus, () => serverSocket.status);
}
