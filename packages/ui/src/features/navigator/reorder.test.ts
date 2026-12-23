import { describe, expect, it } from 'vitest';
import type { PublicConnection } from '@dbstudio/shared';
import { reorderConnections } from './reorder';

const c = (id: string, groupId: string | null) => ({ id, groupId }) as PublicConnection;

describe('reorderConnections', () => {
  const list = [c('a', null), c('b', 'g1'), c('c', 'g1'), c('d', null)];

  it('moves before another connection, adopting its group', () => {
    expect(reorderConnections(list, 'd', { groupId: 'g1', beforeId: 'c' })).toEqual([
      { id: 'a', groupId: null, sortOrder: 0 },
      { id: 'b', groupId: 'g1', sortOrder: 1 },
      { id: 'd', groupId: 'g1', sortOrder: 2 },
      { id: 'c', groupId: 'g1', sortOrder: 3 },
    ]);
  });

  it('appends to the end of a group or of the top level', () => {
    expect(reorderConnections(list, 'a', { groupId: 'g1' }).map((x) => [x.id, x.groupId])).toEqual([
      ['b', 'g1'],
      ['c', 'g1'],
      ['a', 'g1'],
      ['d', null],
    ]);
    expect(reorderConnections(list, 'b', { groupId: null }).map((x) => x.id)).toEqual([
      'a',
      'c',
      'd',
      'b',
    ]);
  });
});
