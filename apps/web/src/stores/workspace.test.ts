import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from './workspace';
import { bindWorkspaceToUser, releaseWorkspace } from './workspace-sync';

describe('workspace store', () => {
  /** What the server holds; every save gets a new version. */
  let server: {
    state: { tabs: unknown[]; activeId: string | null } | null;
    updatedAt: string | null;
  };
  let version = 0;
  beforeEach(() => {
    localStorage.clear();
    useWorkspace.getState().reset();
    server = { state: null, updatedAt: null };
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method === 'PUT')
        server = { state: JSON.parse(init.body as string), updatedAt: `v${++version}` };
      return new Response(JSON.stringify(server));
    });
  });
  afterEach(async () => {
    await releaseWorkspace();
    vi.unstubAllGlobals();
  });

  it('opens, focuses singletons and closes tabs', () => {
    const s = useWorkspace.getState();
    const a = s.openTab({ kind: 'admin-users', title: 'Users' }, { singleton: true });
    const b = useWorkspace
      .getState()
      .openTab({ kind: 'admin-users', title: 'Users' }, { singleton: true });
    expect(a).toBe(b);
    expect(useWorkspace.getState().tabs).toHaveLength(2);
    useWorkspace.getState().closeTab(a);
    expect(useWorkspace.getState().activeId).toBe('welcome');
  });

  it('keeps a separate saved workspace per user', async () => {
    await bindWorkspaceToUser('u1');
    useWorkspace.getState().openTab({ kind: 'admin-users', title: 'Users' });
    await bindWorkspaceToUser('u2');
    expect(useWorkspace.getState().tabs).toHaveLength(1);
    await bindWorkspaceToUser('u1');
    expect(useWorkspace.getState().tabs).toHaveLength(2);
  });

  it('saves to the server, and takes over tabs another browser saved', async () => {
    await bindWorkspaceToUser('u3');
    useWorkspace.getState().openTab({ kind: 'jobs', title: 'Jobs' });
    await releaseWorkspace();
    expect(server.state?.tabs).toHaveLength(2);

    // Nobody else saved: the local copy is used, also when it is newer.
    await bindWorkspaceToUser('u3');
    expect(useWorkspace.getState().tabs.map((t) => t.kind)).toEqual(['welcome', 'jobs']);
    await releaseWorkspace();

    server = {
      state: {
        tabs: [
          { id: 'm', kind: 'models', title: 'Models' },
          { id: 'x', kind: 'from-a-newer-version', title: '?' },
        ],
        activeId: 'x',
      },
      updatedAt: 'other',
    };
    await bindWorkspaceToUser('u3');
    expect(useWorkspace.getState()).toMatchObject({ tabs: [{ id: 'm' }], activeId: 'm' });
  });
});
