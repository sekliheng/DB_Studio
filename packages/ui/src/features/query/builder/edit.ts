import type {
  BuilderColumn,
  BuilderJoin,
  BuilderQuery,
  BuilderTable,
  TableStructure,
} from '@dbstudio/shared';

/** Pure edits of a builder query. */

const newId = () => crypto.randomUUID().slice(0, 8);

/** Reference name of a table in the query: its alias, else its name. */
export const refName = (t: BuilderTable) => t.alias || t.name;

/** Adds a table (with an alias when the name is already used) at the next free spot. */
export function addTable(
  q: BuilderQuery,
  t: { name: string; schema?: string; database?: string },
  at?: { x: number; y: number },
): [BuilderQuery, BuilderTable] {
  const used = new Set(q.tables.map((x) => refName(x).toLowerCase()));
  let alias: string | undefined;
  if (used.has(t.name.toLowerCase())) {
    let n = 2;
    while (used.has(`${t.name}${n}`.toLowerCase())) n++;
    alias = `${t.name}${n}`;
  }
  const table: BuilderTable = {
    id: newId(),
    name: t.name,
    schema: t.schema,
    database: t.database,
    alias,
    x: at?.x ?? q.tables.length * 260 + 20,
    y: at?.y ?? 20,
  };
  return [{ ...q, tables: [...q.tables, table] }, table];
}

/**
 * Joins a newly added table to the tables already there along foreign keys (either direction),
 * as inner joins. `structures` maps table id → structure, when loaded.
 */
export function autoJoin(
  q: BuilderQuery,
  added: BuilderTable,
  structures: Map<string, TableStructure>,
): BuilderQuery {
  const joins: BuilderJoin[] = [];
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const mine = structures.get(added.id);
  for (const other of q.tables) {
    if (other.id === added.id) continue;
    const theirs = structures.get(other.id);
    for (const fk of mine?.foreignKeys ?? [])
      if (same(fk.refTable, other.name))
        joins.push({
          id: newId(),
          type: 'inner',
          left: other.id,
          right: added.id,
          on: fk.columns.map((c, i) => ({ left: fk.refColumns[i] ?? c, right: c })),
        });
    for (const fk of theirs?.foreignKeys ?? [])
      if (same(fk.refTable, added.name))
        joins.push({
          id: newId(),
          type: 'inner',
          left: other.id,
          right: added.id,
          on: fk.columns.map((c, i) => ({ left: c, right: fk.refColumns[i] ?? c })),
        });
  }
  // One join per table pair: the first foreign key found.
  const seen = new Set<string>();
  const unique = joins.filter((j) => {
    const k = [j.left, j.right].sort().join();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { ...q, joins: [...q.joins, ...unique] };
}

export function removeTable(q: BuilderQuery, id: string): BuilderQuery {
  const keep = (c: BuilderColumn) => c.table !== id;
  return {
    ...q,
    tables: q.tables.filter((t) => t.id !== id),
    joins: q.joins.filter((j) => j.left !== id && j.right !== id),
    columns: q.columns.filter(keep),
    where: q.where.filter((c) => keep(c.left)),
    groupBy: q.groupBy.filter(keep),
    having: q.having.filter((c) => keep(c.left)),
    orderBy: q.orderBy.filter(keep),
  };
}

export function isSelected(q: BuilderQuery, table: string, column: string): boolean {
  return q.columns.some((c) => c.table === table && c.column === column && !c.aggregate);
}

export function toggleColumn(q: BuilderQuery, table: string, column: string): BuilderQuery {
  return isSelected(q, table, column)
    ? {
        ...q,
        columns: q.columns.filter(
          (c) => !(c.table === table && c.column === column && !c.aggregate),
        ),
      }
    : { ...q, columns: [...q.columns, { table, column }] };
}

export function addJoin(
  q: BuilderQuery,
  left: string,
  leftColumn: string,
  right: string,
  rightColumn: string,
): BuilderQuery {
  const existing = q.joins.find(
    (j) => (j.left === left && j.right === right) || (j.left === right && j.right === left),
  );
  if (existing) {
    const pair =
      existing.left === left
        ? { left: leftColumn, right: rightColumn }
        : { left: rightColumn, right: leftColumn };
    return {
      ...q,
      joins: q.joins.map((j) => (j === existing ? { ...j, on: [...j.on, pair] } : j)),
    };
  }
  return {
    ...q,
    joins: [
      ...q.joins,
      { id: newId(), type: 'inner', left, right, on: [{ left: leftColumn, right: rightColumn }] },
    ],
  };
}

/** Replaces item `i` of a list (or removes it when `v` is undefined). */
export function setAt<T>(list: T[], i: number, v: T | undefined): T[] {
  return v === undefined ? list.filter((_, k) => k !== i) : list.map((x, k) => (k === i ? v : x));
}
