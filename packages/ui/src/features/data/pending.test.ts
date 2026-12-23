import { describe, expect, it } from 'vitest';
import {
  EMPTY_PENDING,
  cellState,
  displayRow,
  insertRow,
  isDirty,
  setCell,
  toChanges,
  toggleDelete,
} from './pending';

const cols = ['id', 'name', 'qty'];
const rows = [
  [1, 'a', 10],
  [2, 'b', 20],
];

describe('pending changes', () => {
  it('records edits and drops them when the value goes back', () => {
    let p = setCell(EMPTY_PENDING, rows, cols, 0, 'name', 'x');
    expect(displayRow(p, rows, cols, 0)).toEqual([1, 'x', 10]);
    expect(cellState(p, 2, 0, 'name')).toBe('edited');
    p = setCell(p, rows, cols, 0, 'name', 'a');
    expect(isDirty(p)).toBe(false);
  });

  it('inserts rows after the loaded ones and edits them', () => {
    let p = insertRow(EMPTY_PENDING);
    p = setCell(p, rows, cols, 2, 'name', 'new');
    expect(displayRow(p, rows, cols, 2)).toEqual([undefined, 'new', undefined]);
    expect(cellState(p, 2, 2, 'id')).toBe('inserted');
    // Deleting an inserted row just removes it.
    expect(toggleDelete(p, 2, [2]).inserted).toEqual([]);
  });

  it('toggles deletion and orders changes deletes, updates, inserts', () => {
    let p = setCell(EMPTY_PENDING, rows, cols, 0, 'qty', 11);
    p = setCell(p, rows, cols, 1, 'qty', 21);
    p = toggleDelete(p, 2, [1]);
    p = insertRow(p, { name: 'c' });
    expect(toChanges(p, rows, cols, ['id'])).toEqual([
      { kind: 'delete', key: { id: 2 } },
      { kind: 'update', key: { id: 1 }, values: { qty: 11 } },
      { kind: 'insert', values: { name: 'c' } },
    ]);
    expect(toggleDelete(p, 2, [1]).deleted).toEqual([]);
  });
});
