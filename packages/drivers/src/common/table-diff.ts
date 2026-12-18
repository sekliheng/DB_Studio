import type {
  CheckDef,
  ColumnDef,
  ForeignKeyDef,
  IndexDef,
  TableStructure,
  TriggerDef,
} from '@dbstudio/shared';
import type { TableDiff } from '../types.js';

/**
 * Engine-neutral comparison of two table structures. The engine modules render the result as
 * ALTER statements.
 */
export interface ColumnChange {
  before: ColumnDef;
  after: ColumnDef;
  renamed: boolean;
}

export interface TableDelta {
  renamedTable?: { from: string; to: string };
  addedColumns: ColumnDef[];
  droppedColumns: ColumnDef[];
  /** Kept columns (possibly renamed) whose definition or name changed. */
  changedColumns: ColumnChange[];
  /** Column order (after names) when kept columns changed relative order or columns were added mid-table. */
  orderChanged: boolean;
  primaryKey: { drop: boolean; add?: { name?: string; columns: string[] } };
  indexes: { drop: IndexDef[]; add: IndexDef[] };
  uniques: { drop: IndexDef[]; add: IndexDef[] };
  foreignKeys: { drop: ForeignKeyDef[]; add: ForeignKeyDef[] };
  checks: { drop: CheckDef[]; add: CheckDef[] };
  triggers: { drop: TriggerDef[]; add: TriggerDef[] };
  commentChanged: boolean;
  changedOptions: Record<string, { before?: string; after?: string }>;
}

const json = (v: unknown) => JSON.stringify(v);

function byName<T extends { name: string }>(
  before: T[],
  after: T[],
  same: (a: T, b: T) => boolean,
) {
  const old = new Map(before.map((x) => [x.name, x]));
  const neu = new Map(after.map((x) => [x.name, x]));
  const drop = before.filter((b) => {
    const a = neu.get(b.name);
    return !a || !same(b, a);
  });
  const add = after.filter((a) => {
    const b = old.get(a.name);
    return !b || !same(b, a);
  });
  return { drop, add };
}

const normIndex = (i: IndexDef) =>
  json({
    c: i.columns.map((c) => [c.name, c.expression ?? null, c.order ?? 'asc', c.length ?? null]),
    u: Boolean(i.unique),
    m: (i.method ?? '').toLowerCase().replace(/^btree$/, ''),
    w: i.where ?? null,
    k: i.comment ?? null,
  });

const normFk = (f: ForeignKeyDef) =>
  json([
    f.columns,
    f.refSchema ?? null,
    f.refTable,
    f.refColumns,
    f.onUpdate === 'RESTRICT' ? 'NO ACTION' : (f.onUpdate ?? 'NO ACTION'),
    f.onDelete === 'RESTRICT' ? 'NO ACTION' : (f.onDelete ?? 'NO ACTION'),
  ]);

/** Columns compare on everything except the name (renames are tracked separately). */
export const columnBody = (c: ColumnDef) => json({ ...c, name: undefined });

export function diffTables(diff: TableDiff): TableDelta {
  const { before, after } = diff;
  const renamed = diff.renamedColumns ?? {};
  const newNameOf = (old: string) => renamed[old] ?? old;
  const afterNames = new Set(after.columns.map((c) => c.name));
  const keptOld = before.columns.filter((c) => afterNames.has(newNameOf(c.name)));
  const keptNew = new Set(keptOld.map((c) => newNameOf(c.name)));

  const changedColumns: ColumnChange[] = [];
  for (const b of keptOld) {
    const a = after.columns.find((c) => c.name === newNameOf(b.name))!;
    const isRenamed = a.name !== b.name;
    if (isRenamed || columnBody(a) !== columnBody(b))
      changedColumns.push({ before: b, after: a, renamed: isRenamed });
  }

  // Order: compare the after sequence against before with renames applied and added columns
  // only counting when they are not appended at the end.
  const beforeSeq = keptOld.map((c) => newNameOf(c.name));
  const afterSeq = after.columns.map((c) => c.name);
  const keptAfterSeq = afterSeq.filter((n) => keptNew.has(n));
  const lastKept = afterSeq.findLastIndex((n) => keptNew.has(n));
  const insertedMid = afterSeq.some((n, i) => !keptNew.has(n) && i < lastKept);
  const orderChanged = json(beforeSeq) !== json(keptAfterSeq) || insertedMid;

  const pkBefore = before.primaryKey?.columns.map(newNameOf) ?? [];
  const pkAfter = after.primaryKey?.columns ?? [];
  const pkChanged = json(pkBefore) !== json(pkAfter);
  // A renamed column keeps its constraints; compare constraint columns with renames applied.
  const renameCols = <T extends { columns: unknown[] }>(x: T): T => ({
    ...x,
    columns: (x.columns as ({ name: string } | string)[]).map((c) =>
      typeof c === 'string' ? newNameOf(c) : { ...c, name: newNameOf(c.name) },
    ),
  });

  const options: TableDelta['changedOptions'] = {};
  for (const k of new Set([...Object.keys(before.options), ...Object.keys(after.options)])) {
    if ((before.options[k] ?? '') !== (after.options[k] ?? ''))
      options[k] = { before: before.options[k], after: after.options[k] };
  }

  return {
    renamedTable: before.name !== after.name ? { from: before.name, to: after.name } : undefined,
    addedColumns: after.columns.filter((c) => !keptNew.has(c.name)),
    droppedColumns: before.columns.filter((c) => !afterNames.has(newNameOf(c.name))),
    changedColumns,
    orderChanged,
    primaryKey: {
      drop: pkChanged && pkBefore.length > 0,
      add:
        pkChanged && pkAfter.length
          ? { name: after.primaryKey?.name, columns: pkAfter }
          : undefined,
    },
    indexes: byName(
      before.indexes.map(renameCols),
      after.indexes,
      (a, b) => normIndex(a) === normIndex(b),
    ),
    uniques: byName(
      before.uniques.map(renameCols),
      after.uniques,
      (a, b) => normIndex(a) === normIndex(b),
    ),
    foreignKeys: byName(
      before.foreignKeys.map(renameCols),
      after.foreignKeys,
      (a, b) => normFk(a) === normFk(b),
    ),
    checks: byName(before.checks, after.checks, (a, b) => a.expression === b.expression),
    triggers: byName(before.triggers, after.triggers, (a, b) => json(a) === json(b)),
    commentChanged: (before.comment ?? '') !== (after.comment ?? ''),
    changedOptions: options,
  };
}

/** True when applying the diff can lose data or objects. */
export function isDestructiveDelta(d: TableDelta): boolean {
  return (
    d.droppedColumns.length > 0 ||
    d.triggers.drop.some((t) => !d.triggers.add.some((a) => a.name === t.name)) ||
    d.changedColumns.some(
      (c) =>
        c.before.dataType !== c.after.dataType ||
        (c.after.length ?? Infinity) < (c.before.length ?? Infinity) ||
        (c.after.precision ?? Infinity) < (c.before.precision ?? Infinity),
    )
  );
}

export type { TableStructure };
