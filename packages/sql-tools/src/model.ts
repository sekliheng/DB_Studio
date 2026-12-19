import type {
  CheckDef,
  ColumnDef,
  ForeignKeyDef,
  IndexColumn,
  IndexDef,
  ModelColumn,
  ModelDocument,
  ModelEntity,
  ModelIndex,
  ModelRelationship,
  TableStructure,
} from '@dbstudio/shared';

/**
 * Data models ↔ table structures. Reverse engineering turns `TableStructure`s into entities and
 * relationships (foreign keys); forward engineering turns entities back into `TableStructure`s
 * the drivers' DDL generators understand, adding a junction table per N:M relationship. Details
 * the model does not edit travel in each element's `native` record so a round trip is lossless.
 */

export type IdGen = () => string;
const randomId: IdGen = () => globalThis.crypto.randomUUID();

export interface ModelLocation {
  database?: string;
  schema?: string;
}

const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const NATIVE_COLUMN_KEYS = [
  'unsigned',
  'zerofill',
  'charset',
  'collation',
  'generated',
  'identity',
  'onUpdate',
  'enumValues',
] as const;

const sameNames = (a: string[], b: string[]) =>
  a.length === b.length && a.every((n, i) => n.toLowerCase() === b[i]!.toLowerCase());
const sameSet = (a: string[], b: string[]) => sameNames([...a].sort(), [...b].sort());

/* -------------------------------- reverse engineering -------------------------------- */

export function tableToEntity(table: TableStructure, newId: IdGen = randomId): ModelEntity {
  const pk = table.primaryKey?.columns ?? [];
  const singleUniques = new Map<string, IndexDef>();
  for (const u of table.uniques)
    if (u.columns.length === 1 && !u.columns[0]!.expression)
      singleUniques.set(u.columns[0]!.name.toLowerCase(), u);

  const columns: ModelColumn[] = table.columns.map((c) => {
    const native: Record<string, unknown> = {};
    for (const k of NATIVE_COLUMN_KEYS) if (c[k] !== undefined) native[k] = c[k];
    const unique = singleUniques.get(c.name.toLowerCase());
    if (unique) native.uniqueName = unique.name;
    return defined({
      id: newId(),
      name: c.name,
      dataType: c.dataType,
      length: c.length,
      precision: c.precision,
      scale: c.scale,
      nullable: c.nullable,
      defaultValue: c.defaultValue ?? undefined,
      autoIncrement: c.autoIncrement || undefined,
      primaryKey: pk.some((p) => p.toLowerCase() === c.name.toLowerCase()) || undefined,
      unique: unique ? true : undefined,
      comment: c.comment,
      native: Object.keys(native).length ? native : undefined,
    });
  });
  const idOf = new Map(columns.map((c) => [c.name.toLowerCase(), c.id]));

  const toIndex = (ix: IndexDef, constraint: boolean): ModelIndex | undefined => {
    const ids = ix.columns
      .filter((c) => !c.expression)
      .map((c) => idOf.get(c.name.toLowerCase()))
      .filter((v): v is string => !!v);
    if (!ids.length) return undefined;
    const plain = ix.columns.every((c) => !c.expression && !c.order && !c.length);
    const native = defined({
      constraint: constraint || undefined,
      method: ix.method,
      where: ix.where,
      comment: ix.comment,
      columns: plain ? undefined : ix.columns,
    });
    return defined({
      id: newId(),
      name: ix.name,
      columns: ids,
      unique: ix.unique || undefined,
      native: Object.keys(native).length ? native : undefined,
    });
  };
  const indexes = [
    ...table.uniques
      .filter((u) => singleUniques.get(u.columns[0]?.name.toLowerCase() ?? '') !== u)
      .map((u) => toIndex(u, true)),
    ...table.indexes.filter((i) => !i.primary).map((i) => toIndex(i, false)),
  ].filter((i): i is ModelIndex => !!i);

  const native = defined({
    primaryKeyName: table.primaryKey?.name,
    /** PK column order when it differs from the column order. */
    primaryKeyOrder:
      pk.length > 1 &&
      !sameNames(
        pk,
        table.columns
          .map((c) => c.name)
          .filter((n) => pk.some((p) => p.toLowerCase() === n.toLowerCase())),
      )
        ? pk
        : undefined,
    checks: table.checks.length ? table.checks : undefined,
    options: Object.keys(table.options).length ? table.options : undefined,
  });
  return defined({
    id: newId(),
    name: table.name,
    comment: table.comment,
    columns,
    indexes,
    x: 0,
    y: 0,
    native: Object.keys(native).length ? native : undefined,
  });
}

/** Builds a model from tables of one schema; foreign keys between them become relationships. */
export function reverseModel(
  engine: ModelDocument['engine'],
  tables: TableStructure[],
  at: ModelLocation = {},
  newId: IdGen = randomId,
): ModelDocument {
  const entities = tables.map((t) => tableToEntity(t, newId));
  const byName = new Map(entities.map((e) => [e.name.toLowerCase(), e]));
  const relationships: ModelRelationship[] = [];
  tables.forEach((t, i) => {
    const child = entities[i]!;
    const external: ForeignKeyDef[] = [];
    for (const fk of t.foreignKeys) {
      const sameSchema =
        !fk.refSchema || !at.schema || fk.refSchema.toLowerCase() === at.schema.toLowerCase();
      const parent = sameSchema ? byName.get(fk.refTable.toLowerCase()) : undefined;
      const colId = (e: ModelEntity, n: string) =>
        e.columns.find((c) => c.name.toLowerCase() === n.toLowerCase())?.id;
      const pairs = parent
        ? fk.columns.map((c, k) => ({
            from: colId(child, c),
            to: colId(parent, fk.refColumns[k] ?? ''),
          }))
        : [];
      if (!parent || pairs.some((p) => !p.from || !p.to)) {
        external.push(fk);
        continue;
      }
      relationships.push(
        defined({
          id: newId(),
          name: fk.name,
          from: child.id,
          to: parent.id,
          cardinality: isOneToOne(t, fk.columns) ? ('1:1' as const) : ('1:N' as const),
          columns: pairs as { from: string; to: string }[],
          onDelete: fk.onDelete,
          onUpdate: fk.onUpdate,
        }),
      );
    }
    if (external.length) child.native = { ...child.native, externalForeignKeys: external };
  });
  return layoutModel({
    version: 1,
    engine,
    schema: at.schema ?? at.database,
    entities,
    relationships,
    notes: [],
    layers: [],
  });
}

/** A foreign key is one-to-one when its columns are the primary key or a unique key. */
function isOneToOne(t: TableStructure, cols: string[]): boolean {
  if (t.primaryKey && sameSet(t.primaryKey.columns, cols)) return true;
  return [...t.uniques, ...t.indexes.filter((i) => i.unique)].some(
    (u) =>
      u.columns.every((c) => !c.expression) &&
      sameSet(
        u.columns.map((c) => c.name),
        cols,
      ),
  );
}

/* -------------------------------- forward engineering -------------------------------- */

function toColumnDef(c: ModelColumn): ColumnDef {
  const native = (c.native ?? {}) as Partial<ColumnDef>;
  const out: ColumnDef = defined({
    name: c.name,
    dataType: c.dataType,
    length: c.length,
    precision: c.precision,
    scale: c.scale,
    nullable: c.primaryKey ? false : c.nullable,
    defaultValue: c.defaultValue,
    autoIncrement: c.autoIncrement || undefined,
    comment: c.comment || undefined,
  });
  for (const k of NATIVE_COLUMN_KEYS)
    if (native[k] !== undefined) Object.assign(out, { [k]: native[k] });
  // Turning auto-increment off in the model also drops an identity kept from the database.
  if (!c.autoIncrement) delete out.identity;
  return out;
}

const entityName = (doc: ModelDocument, id: string) => doc.entities.find((e) => e.id === id);

/** The table an entity forward-engineers to (columns, keys, indexes, outgoing foreign keys). */
export function entityToTable(
  doc: ModelDocument,
  entity: ModelEntity,
  at: ModelLocation = {},
): TableStructure {
  const native = (entity.native ?? {}) as {
    primaryKeyName?: string;
    primaryKeyOrder?: string[];
    checks?: CheckDef[];
    options?: Record<string, string>;
    externalForeignKeys?: ForeignKeyDef[];
  };
  const nameOf = new Map(entity.columns.map((c) => [c.id, c.name]));
  let pk = entity.columns.filter((c) => c.primaryKey).map((c) => c.name);
  if (native.primaryKeyOrder && sameSet(native.primaryKeyOrder, pk)) pk = native.primaryKeyOrder;

  const uniques: IndexDef[] = entity.columns
    .filter((c) => c.unique && !(c.primaryKey && pk.length === 1))
    .map((c) => ({
      name:
        ((c.native ?? {}) as { uniqueName?: string }).uniqueName ?? `uq_${entity.name}_${c.name}`,
      columns: [{ name: c.name }],
      unique: true,
    }));
  const indexes: IndexDef[] = [];
  for (const ix of entity.indexes) {
    const names = ix.columns.map((id) => nameOf.get(id)).filter((n): n is string => !!n);
    if (!names.length) continue;
    const n = (ix.native ?? {}) as Partial<IndexDef> & { constraint?: boolean };
    const keep =
      n.columns &&
      sameNames(
        n.columns.filter((c) => !c.expression).map((c) => c.name),
        names,
      );
    const def: IndexDef = defined({
      name: ix.name,
      columns: keep ? (n.columns as IndexColumn[]) : names.map((name) => ({ name })),
      unique: !!ix.unique,
      method: n.method,
      where: n.where,
      comment: n.comment,
    });
    (n.constraint && ix.unique ? uniques : indexes).push(def);
  }

  const foreignKeys: ForeignKeyDef[] = doc.relationships
    .filter((r) => r.from === entity.id && r.cardinality !== 'N:M')
    .flatMap((r) => {
      const parent = entityName(doc, r.to);
      if (!parent || !r.columns.length) return [];
      const pName = new Map(parent.columns.map((c) => [c.id, c.name]));
      const cols = r.columns.map((p) => [nameOf.get(p.from), pName.get(p.to)] as const);
      if (cols.some(([a, b]) => !a || !b)) return [];
      return [
        defined({
          name: r.name || `fk_${entity.name}_${parent.name}`,
          columns: cols.map(([a]) => a!),
          refSchema: at.schema,
          refTable: parent.name,
          refColumns: cols.map(([, b]) => b!),
          onDelete: r.onDelete,
          onUpdate: r.onUpdate,
        }),
      ];
    });
  for (const fk of native.externalForeignKeys ?? [])
    if (
      fk.columns.every((c) => entity.columns.some((m) => m.name.toLowerCase() === c.toLowerCase()))
    )
      foreignKeys.push(fk);

  return defined({
    ...at,
    name: entity.name,
    columns: entity.columns.map(toColumnDef),
    primaryKey: pk.length ? defined({ name: native.primaryKeyName, columns: pk }) : undefined,
    indexes,
    foreignKeys,
    uniques,
    checks: native.checks ?? [],
    triggers: [],
    comment: entity.comment || undefined,
    options: native.options ?? {},
  });
}

/** The junction table of an N:M relationship: both sides' primary keys, cascading deletes. */
export function junctionTable(
  doc: ModelDocument,
  rel: ModelRelationship,
  at: ModelLocation = {},
): TableStructure | undefined {
  const a = entityName(doc, rel.from);
  const b = entityName(doc, rel.to);
  if (!a || !b) return undefined;
  const side = (e: ModelEntity) => {
    const keys = e.columns.filter((c) => c.primaryKey);
    return keys.map((k) => ({ key: k, name: `${e.name}_${k.name}` }));
  };
  const left = side(a);
  const right = side(b);
  if (!left.length || !right.length) return undefined;
  if (a.id === b.id) right.forEach((r) => (r.name = `related_${r.name}`));
  const name = rel.name || `${a.name}_${b.name}`;
  const col = (k: ModelColumn, n: string): ColumnDef => {
    const def = toColumnDef({
      ...k,
      name: n,
      autoIncrement: false,
      defaultValue: undefined,
      unique: false,
      comment: undefined,
    });
    delete def.identity;
    delete def.generated;
    return { ...def, nullable: false };
  };
  const fk = (e: ModelEntity, cols: typeof left): ForeignKeyDef =>
    defined({
      name: `fk_${name}_${e.name}${e === b && a.id === b.id ? '_related' : ''}`,
      columns: cols.map((c) => c.name),
      refSchema: at.schema,
      refTable: e.name,
      refColumns: cols.map((c) => c.key.name),
      onDelete: rel.onDelete ?? 'CASCADE',
      onUpdate: rel.onUpdate,
    });
  return {
    ...at,
    name,
    columns: [...left, ...right].map((c) => col(c.key, c.name)),
    primaryKey: { columns: [...left, ...right].map((c) => c.name) },
    indexes: [],
    foreignKeys: [fk(a, left), fk(b, right)],
    uniques: [],
    checks: [],
    triggers: [],
    options: {},
  };
}

/** Every table the model forward-engineers to, entities first, then junction tables. */
export function modelTables(doc: ModelDocument, at: ModelLocation = {}): TableStructure[] {
  return [
    ...doc.entities.map((e) => entityToTable(doc, e, at)),
    ...doc.relationships
      .filter((r) => r.cardinality === 'N:M')
      .map((r) => junctionTable(doc, r, at))
      .filter((t): t is TableStructure => !!t),
  ];
}

/* ------------------------------------- checks ------------------------------------- */

export type ModelProblemCode =
  'duplicateTable' | 'duplicateColumn' | 'noColumns' | 'relationshipColumns' | 'junctionNeedsKeys';

export interface ModelProblem {
  code: ModelProblemCode;
  /** Entity or relationship name the problem is about. */
  subject: string;
}

/** Problems that would make forward engineering fail or silently skip something. */
export function checkModel(doc: ModelDocument): ModelProblem[] {
  const out: ModelProblem[] = [];
  const seen = new Set<string>();
  for (const e of doc.entities) {
    const key = e.name.toLowerCase();
    if (seen.has(key)) out.push({ code: 'duplicateTable', subject: e.name });
    seen.add(key);
    if (!e.columns.length) out.push({ code: 'noColumns', subject: e.name });
    const cols = new Set<string>();
    for (const c of e.columns) {
      if (cols.has(c.name.toLowerCase()))
        out.push({ code: 'duplicateColumn', subject: `${e.name}.${c.name}` });
      cols.add(c.name.toLowerCase());
    }
  }
  for (const r of doc.relationships) {
    const a = entityName(doc, r.from);
    const b = entityName(doc, r.to);
    const subject = r.name || `${a?.name ?? '?'} → ${b?.name ?? '?'}`;
    if (!a || !b) {
      out.push({ code: 'relationshipColumns', subject });
      continue;
    }
    if (r.cardinality === 'N:M') {
      if (!a.columns.some((c) => c.primaryKey) || !b.columns.some((c) => c.primaryKey))
        out.push({ code: 'junctionNeedsKeys', subject });
      continue;
    }
    const ok =
      r.columns.length > 0 &&
      r.columns.every(
        (p) => a.columns.some((c) => c.id === p.from) && b.columns.some((c) => c.id === p.to),
      );
    if (!ok) out.push({ code: 'relationshipColumns', subject });
  }
  return out;
}

/* ------------------------------------- layout ------------------------------------- */

export const ENTITY_WIDTH = 240;
const COLUMN_GAP = 100;
const ROW_GAP = 40;
/** Approximate rendered height of an entity node (header + one row per column). */
export const entityHeight = (e: ModelEntity) => 36 + 24 * Math.max(1, e.columns.length) + 8;

/**
 * Layered layout: parents (referenced tables) to the left, each table one column right of its
 * deepest parent; within a column, tables are stacked in name order.
 */
export function layoutModel(doc: ModelDocument): ModelDocument {
  const parents = new Map<string, string[]>();
  for (const r of doc.relationships)
    if (r.from !== r.to && r.cardinality !== 'N:M')
      parents.set(r.from, [...(parents.get(r.from) ?? []), r.to]);
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const d = Math.max(-1, ...(parents.get(id) ?? []).map(depthOf)) + 1;
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  const columns = new Map<number, ModelEntity[]>();
  for (const e of [...doc.entities].sort((a, b) => a.name.localeCompare(b.name))) {
    const d = depthOf(e.id);
    columns.set(d, [...(columns.get(d) ?? []), e]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [d, list] of columns) {
    let y = 0;
    for (const e of list) {
      pos.set(e.id, { x: d * (ENTITY_WIDTH + COLUMN_GAP), y });
      y += entityHeight(e) + ROW_GAP;
    }
  }
  return { ...doc, entities: doc.entities.map((e) => ({ ...e, ...pos.get(e.id)! })) };
}
