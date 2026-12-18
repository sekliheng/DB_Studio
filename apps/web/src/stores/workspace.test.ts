import { beforeEach, describe, expect, it } from 'vitest';
import { bindWorkspaceToUser, useWorkspace } from './workspace';

describe('workspace store', () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspace.getState().reset();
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
});
