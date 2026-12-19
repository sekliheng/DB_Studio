import { api } from '@/lib/api';
import { TAB_KINDS, useWorkspace, type WorkspaceTab } from './workspace';

/** Save this long after the last change. */
const DELAY_MS = 1500;
/** Browsers limit the body of a request sent while the page closes. */
const KEEPALIVE_LIMIT = 60_000;
/** A slow or unreachable server must not hold up the app's start. */
const LOAD_TIMEOUT_MS = 3000;

interface Remote {
  state: { tabs: WorkspaceTab[]; activeId: string | null } | null;
  updatedAt: string | null;
}

let stop: (() => void) | undefined;
let flush: (() => Promise<void>) | undefined;

const loadRemote = () =>
  Promise.race([
    api<Remote>('GET', '/workspace').catch(() => undefined),
    new Promise<undefined>((r) => setTimeout(() => r(undefined), LOAD_TIMEOUT_MS)),
  ]);

/**
 * Restore the user's tabs and keep them saved on the server. The browser's own copy is used unless
 * another browser saved since (the server's version is not the last one seen here).
 */
export async function bindWorkspaceToUser(userId: string): Promise<void> {
  stop?.();
  const name = `dbs-workspace:${userId}`;
  const revKey = `${name}:rev`;
  useWorkspace.persist.setOptions({ name });
  const remote = await loadRemote();
  const local = localStorage.getItem(name);
  if (remote?.state && remote.updatedAt !== localStorage.getItem(revKey)) {
    const tabs = remote.state.tabs.filter((t) => TAB_KINDS.includes(t.kind));
    const { activeId } = remote.state;
    useWorkspace.setState({
      tabs,
      activeId: tabs.some((t) => t.id === activeId) ? activeId : (tabs[0]?.id ?? null),
    });
    localStorage.setItem(revKey, remote.updatedAt!);
  } else if (local) await useWorkspace.persist.rehydrate();
  else useWorkspace.getState().reset();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = () => {
    const { tabs, activeId } = useWorkspace.getState();
    return { tabs, activeId };
  };
  const save = async () => {
    clearTimeout(timer);
    timer = undefined;
    try {
      const r = await api<{ updatedAt: string }>('PUT', '/workspace', body());
      localStorage.setItem(revKey, r.updatedAt);
    } catch {
      // Offline or signed out: the browser's copy stays, and the next change tries again.
    }
  };
  const unsubscribe = useWorkspace.subscribe((s, prev) => {
    if (s.tabs === prev.tabs && s.activeId === prev.activeId) return;
    clearTimeout(timer);
    timer = setTimeout(() => void save(), DELAY_MS);
  });
  const onHide = () => {
    if (!timer) return;
    const text = JSON.stringify(body());
    if (text.length > KEEPALIVE_LIMIT) return;
    clearTimeout(timer);
    timer = undefined;
    void fetch('/api/workspace', {
      method: 'PUT',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: text,
    }).catch(() => undefined);
  };
  window.addEventListener('pagehide', onHide);
  flush = async () => {
    if (timer) await save();
  };
  stop = () => {
    clearTimeout(timer);
    unsubscribe();
    window.removeEventListener('pagehide', onHide);
    stop = flush = undefined;
  };
}

/** Save now and stop (before signing out). */
export async function releaseWorkspace(): Promise<void> {
  await flush?.();
  stop?.();
}
