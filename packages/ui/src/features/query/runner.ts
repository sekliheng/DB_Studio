import type { ClientMessage, ServerMessage } from '@dbstudio/shared';
import i18n from '@/i18n';
import { serverSocket } from '@/lib/socket';
import { reduceMessage, useQueryRuntime } from './runtime';

export interface SessionTarget {
  connectionId: string;
  database?: string;
  schema?: string;
}

const runToTab = new Map<string, string>();
const txWaiters = new Map<string, (msg: Extract<ServerMessage, { type: 'tx.result' }>) => void>();
let subscribed = false;

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  serverSocket.subscribe((msg) => {
    if (msg.type === 'tx.result') {
      txWaiters.get(msg.requestId)?.(msg);
      txWaiters.delete(msg.requestId);
      return;
    }
    if (!('runId' in msg)) return;
    const tabId = runToTab.get(msg.runId);
    if (!tabId) return;
    const { update } = useQueryRuntime.getState();
    if (msg.type === 'query.confirm') {
      runToTab.delete(msg.runId);
      update(tabId, () => ({
        runId: undefined,
        startedAt: undefined,
        confirm: { items: msg.items, retry: pendingRetry.get(msg.runId)! },
      }));
      pendingRetry.delete(msg.runId);
      return;
    }
    update(tabId, (t) => reduceMessage(t, msg));
    if (msg.type === 'query.done') {
      runToTab.delete(msg.runId);
      pendingRetry.delete(msg.runId);
    }
  });
}

const pendingRetry = new Map<string, () => void>();

export interface RunOptions {
  /** Where `sql` starts in the editor (for error markers when running a selection). */
  baseOffset?: number;
  mode?: 'results' | 'script';
  stopOnError?: boolean;
  confirmed?: boolean;
  maxRows?: number;
}

/** Run SQL on the session of editor tab `tabId`. Results arrive through the runtime store. */
export function runSql(
  tabId: string,
  target: SessionTarget,
  sql: string,
  opts: RunOptions = {},
): void {
  ensureSubscribed();
  const { update, get } = useQueryRuntime.getState();
  if (get(tabId).runId) return;
  const runId = crypto.randomUUID();
  runToTab.set(runId, tabId);
  pendingRetry.set(runId, () => runSql(tabId, target, sql, { ...opts, confirmed: true }));
  update(tabId, (t) => ({
    runId,
    startedAt: Date.now(),
    results: [],
    marker: undefined,
    confirm: undefined,
    progress: undefined,
    baseOffset: opts.baseOffset ?? 0,
    panel: t.panel === 'plan' ? 'messages' : t.panel,
    log: [
      ...t.log.slice(-500),
      { time: Date.now(), kind: 'info', text: i18n.t('query.log.running') },
    ],
  }));
  const msg: ClientMessage = {
    type: 'query.run',
    runId,
    sessionKey: tabId,
    ...target,
    sql,
    mode: opts.mode ?? 'results',
    stopOnError: opts.stopOnError ?? true,
    confirmed: opts.confirmed ?? false,
    maxRows: opts.maxRows,
  };
  if (!serverSocket.send(msg)) {
    runToTab.delete(runId);
    update(tabId, (t) => ({
      runId: undefined,
      startedAt: undefined,
      log: [...t.log, { time: Date.now(), kind: 'error', text: i18n.t('query.log.offline') }],
    }));
  }
}

export function cancelRun(tabId: string): void {
  const runId = useQueryRuntime.getState().get(tabId).runId;
  if (runId) serverSocket.send({ type: 'query.cancel', runId });
}

export function dismissConfirm(tabId: string): void {
  useQueryRuntime.getState().update(tabId, () => ({ confirm: undefined }));
}

/** BEGIN / COMMIT / ROLLBACK on the tab's session. */
export function sendTx(
  tabId: string,
  target: SessionTarget,
  action: 'begin' | 'commit' | 'rollback',
): Promise<void> {
  ensureSubscribed();
  const requestId = crypto.randomUUID();
  const { update } = useQueryRuntime.getState();
  return new Promise((resolve) => {
    txWaiters.set(requestId, (res) => {
      update(tabId, (t) => ({
        inTransaction: res.inTransaction,
        log: [
          ...t.log,
          res.error
            ? { time: Date.now(), kind: 'error', text: res.error.message }
            : { time: Date.now(), kind: 'info', text: i18n.t(`query.log.tx.${action}`) },
        ],
      }));
      resolve();
    });
    if (!serverSocket.send({ type: 'tx', action, requestId, sessionKey: tabId, ...target })) {
      txWaiters.delete(requestId);
      update(tabId, (t) => ({
        log: [...t.log, { time: Date.now(), kind: 'error', text: i18n.t('query.log.offline') }],
      }));
      resolve();
    }
  });
}

/** Free the server session of a closed tab (rolls back an open transaction). */
export function closeTabSession(tabId: string, connectionId: string): void {
  serverSocket.send({ type: 'session.close', connectionId, sessionKey: tabId });
  useQueryRuntime.getState().remove(tabId);
}
