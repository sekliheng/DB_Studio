import type { CellValue, RowChange, WriteValue } from '@dbstudio/shared';

/**
 * Unsaved grid edits. Rows are addressed by their index in the loaded rows; inserted rows
 * come after them (index >= base row count). Nothing reaches the database until Apply.
 */
export interface Pending {
  /** Loaded row index -> column name -> new value. */
  edits: Record<number, Record<string, WriteValue>>;
  /** Loaded row indexes marked for deletion. */
  deleted: number[];
  /** New rows, column name -> value. Missing columns use the database default. */
  inserted: Record<string, WriteValue>[];
}

export const EMPTY_PENDING: Pending = { edits: {}, deleted: [], inserted: [] };

export function isDirty(p: Pending | undefined): boolean {
  return Boolean(p && (Object.keys(p.edits).length || p.deleted.length || p.inserted.length));
}

export function pendingCount(p: Pending | undefined): number {
  if (!p) return 0;
  return Object.keys(p.edits).length + p.deleted.length + p.inserted.length;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Set one cell. Setting a loaded cell back to its original value drops the edit. */
export function setCell(
  p: Pending,
  baseRows: CellValue[][],
  columns: string[],
  row: number,
  column: string,
  value: WriteValue,
): Pending {
  if (row >= baseRows.length) {
    const i = row - baseRows.length;
    if (!p.inserted[i]) return p;
    const inserted = p.inserted.slice();
    inserted[i] = { ...inserted[i], [column]: value };
    return { ...p, inserted };
  }
  const original = baseRows[row]?.[columns.indexOf(column)];
  const rowEdits = { ...p.edits[row] };
  if (same(original, value)) delete rowEdits[column];
  else rowEdits[column] = value;
  const edits = { ...p.edits };
  if (Object.keys(rowEdits).length) edits[row] = rowEdits;
  else delete edits[row];
  return { ...p, edits };
}

export function insertRow(p: Pending, values: Record<string, WriteValue> = {}): Pending {
  return { ...p, inserted: [...p.inserted, values] };
}

/** Mark rows deleted; inserted rows are simply dropped. Toggles rows already marked. */
export function toggleDelete(p: Pending, baseCount: number, rows: number[]): Pending {
  const deleted = new Set(p.deleted);
  const dropInserted = new Set<number>();
  const allMarked = rows.filter((r) => r < baseCount).every((r) => deleted.has(r));
  for (const r of rows) {
    if (r >= baseCount) dropInserted.add(r - baseCount);
    else if (allMarked) deleted.delete(r);
    else deleted.add(r);
  }
  return {
    ...p,
    deleted: [...deleted].sort((a, b) => a - b),
    inserted: p.inserted.filter((_, i) => !dropInserted.has(i)),
  };
}

/** A loaded row with its pending edits, or an inserted row (unset columns read as undefined). */
export function displayRow(
  p: Pending | undefined,
  baseRows: CellValue[][],
  columns: string[],
  row: number,
): (CellValue | WriteValue | undefined)[] | undefined {
  if (row < baseRows.length) {
    const base = baseRows[row];
    const e = p?.edits[row];
    if (!base || !e) return base;
    return columns.map((c, i) => (c in e ? e[c] : base[i]));
  }
  const ins = p?.inserted[row - baseRows.length];
  return ins ? columns.map((c) => ins[c]) : undefined;
}

export type CellState = 'edited' | 'inserted' | 'deleted' | undefined;

export function cellState(
  p: Pending | undefined,
  baseCount: number,
  row: number,
  column: string,
): CellState {
  if (!p) return undefined;
  if (row >= baseCount) return 'inserted';
  if (p.deleted.includes(row)) return 'deleted';
  return p.edits[row] && column in p.edits[row] ? 'edited' : undefined;
}

/** Key values of a loaded row, as loaded (before edits). */
export function rowKey(
  baseRows: CellValue[][],
  columns: string[],
  keyColumns: string[],
  row: number,
): Record<string, WriteValue> {
  const out: Record<string, WriteValue> = {};
  for (const k of keyColumns) out[k] = baseRows[row]?.[columns.indexOf(k)] ?? null;
  return out;
}

/** Changes to send, in the order deletes, updates, inserts (deleted rows drop their edits). */
export function toChanges(
  p: Pending,
  baseRows: CellValue[][],
  columns: string[],
  keyColumns: string[],
): RowChange[] {
  const deleted = new Set(p.deleted);
  const out: RowChange[] = p.deleted.map((r) => ({
    kind: 'delete',
    key: rowKey(baseRows, columns, keyColumns, r),
  }));
  for (const [r, values] of Object.entries(p.edits)) {
    const row = Number(r);
    if (deleted.has(row)) continue;
    out.push({ kind: 'update', key: rowKey(baseRows, columns, keyColumns, row), values });
  }
  for (const values of p.inserted) out.push({ kind: 'insert', values });
  return out;
}
