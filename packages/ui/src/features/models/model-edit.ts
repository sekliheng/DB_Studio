import type {
  Cardinality,
  ModelColumn,
  ModelDocument,
  ModelEntity,
  ModelNote,
  ModelRelationship,
} from '@dbstudio/shared';
import { entityHeight, ENTITY_WIDTH } from '@dbstudio/sql-tools';

/** Pure edits of a model document; the designer keeps the document as one draft value. */

export const newId = () => crypto.randomUUID();

/** The engine's usual integer and text types, for new columns. */
export function defaultTypes(engine: ModelDocument['engine']): { int: string; text: string } {
  switch (engine) {
    case 'oracle':
      return { int: 'NUMBER', text: 'VARCHAR2' };
    case 'mssql':
      return { int: 'int', text: 'nvarchar' };
    case 'sqlite':
      return { int: 'INTEGER', text: 'TEXT' };
    default:
      return { int: 'int', text: 'varchar' };
  }
}

function freeName(base: string, taken: string[]): string {
  const set = new Set(taken.map((n) => n.toLowerCase()));
  if (!set.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!set.has(`${base}${i}`.toLowerCase())) return `${base}${i}`;
}

export function addEntity(
  doc: ModelDocument,
  at: { x: number; y: number },
): [ModelDocument, string] {
  const types = defaultTypes(doc.engine);
  const id = newId();
  const entity: ModelEntity = {
    id,
    name: freeName(
      'table',
      doc.entities.map((e) => e.name),
    ),
    columns: [
      {
        id: newId(),
        name: 'id',
        dataType: types.int,
        nullable: false,
        primaryKey: true,
        autoIncrement: doc.engine !== 'oracle' ? true : undefined,
      },
    ],
    indexes: [],
    ...at,
  };
  return [{ ...doc, entities: [...doc.entities, entity] }, id];
}

export function addColumn(doc: ModelDocument, entityId: string): ModelDocument {
  const types = defaultTypes(doc.engine);
  return updateEntity(doc, entityId, (e) => ({
    ...e,
    columns: [
      ...e.columns,
      {
        id: newId(),
        name: freeName(
          'column',
          e.columns.map((c) => c.name),
        ),
        dataType: types.text,
        length: doc.engine === 'sqlite' ? undefined : 100,
        nullable: true,
      },
    ],
  }));
}

export function updateEntity(
  doc: ModelDocument,
  id: string,
  fn: (e: ModelEntity) => ModelEntity,
): ModelDocument {
  return { ...doc, entities: doc.entities.map((e) => (e.id === id ? fn(e) : e)) };
}

export function updateColumn(
  doc: ModelDocument,
  entityId: string,
  columnId: string,
  patch: Partial<ModelColumn>,
): ModelDocument {
  return updateEntity(doc, entityId, (e) => ({
    ...e,
    columns: e.columns.map((c) => (c.id === columnId ? { ...c, ...patch } : c)),
  }));
}

export function removeColumn(
  doc: ModelDocument,
  entityId: string,
  columnId: string,
): ModelDocument {
  const d = updateEntity(doc, entityId, (e) => ({
    ...e,
    columns: e.columns.filter((c) => c.id !== columnId),
    indexes: e.indexes
      .map((i) => ({ ...i, columns: i.columns.filter((c) => c !== columnId) }))
      .filter((i) => i.columns.length),
  }));
  // Relationships lose the column pair; one left without pairs is removed.
  return {
    ...d,
    relationships: d.relationships
      .map((r) => ({
        ...r,
        columns: r.columns.filter((p) => p.from !== columnId && p.to !== columnId),
      }))
      .filter((r) => r.cardinality === 'N:M' || r.columns.length),
  };
}

export function moveColumn(doc: ModelDocument, entityId: string, columnId: string, by: number) {
  return updateEntity(doc, entityId, (e) => {
    const i = e.columns.findIndex((c) => c.id === columnId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= e.columns.length) return e;
    const columns = [...e.columns];
    [columns[i], columns[j]] = [columns[j]!, columns[i]!];
    return { ...e, columns };
  });
}

export function removeEntity(doc: ModelDocument, id: string): ModelDocument {
  return {
    ...doc,
    entities: doc.entities.filter((e) => e.id !== id),
    relationships: doc.relationships.filter((r) => r.from !== id && r.to !== id),
  };
}

/**
 * A relationship from child to parent. For 1:1 and 1:N the child gets a foreign key column per
 * parent key column (reusing a column of the same name and type when there is one).
 */
export function addRelationship(
  doc: ModelDocument,
  childId: string,
  parentId: string,
  cardinality: Cardinality = '1:N',
): [ModelDocument, string | undefined] {
  const child = doc.entities.find((e) => e.id === childId);
  const parent = doc.entities.find((e) => e.id === parentId);
  if (!child || !parent) return [doc, undefined];
  const id = newId();
  if (cardinality === 'N:M') {
    const rel: ModelRelationship = {
      id,
      name: freeName(
        `${child.name}_${parent.name}`,
        doc.entities.map((e) => e.name),
      ),
      from: childId,
      to: parentId,
      cardinality,
      columns: [],
    };
    return [{ ...doc, relationships: [...doc.relationships, rel] }, id];
  }
  const keys = parent.columns.filter((c) => c.primaryKey);
  if (!keys.length) return [doc, undefined];
  let columns = [...child.columns];
  const pairs = keys.map((k) => {
    const wanted = `${parent.name}_${k.name}`;
    const existing = columns.find((c) => c.name.toLowerCase() === wanted.toLowerCase());
    if (existing) return { from: existing.id, to: k.id };
    const col: ModelColumn = {
      id: newId(),
      name: freeName(
        wanted,
        columns.map((c) => c.name),
      ),
      dataType: k.dataType,
      length: k.length,
      precision: k.precision,
      scale: k.scale,
      nullable: cardinality !== '1:1',
      unique: cardinality === '1:1' && keys.length === 1 ? true : undefined,
    };
    columns = [...columns, col];
    return { from: col.id, to: k.id };
  });
  const rel: ModelRelationship = {
    id,
    name: `fk_${child.name}_${parent.name}`,
    from: childId,
    to: parentId,
    cardinality,
    columns: pairs,
  };
  return [
    {
      ...updateEntity(doc, childId, (e) => ({ ...e, columns })),
      relationships: [...doc.relationships, rel],
    },
    id,
  ];
}

export function updateRelationship(
  doc: ModelDocument,
  id: string,
  patch: Partial<ModelRelationship>,
): ModelDocument {
  return {
    ...doc,
    relationships: doc.relationships.map((r) => (r.id === id ? { ...r, ...patch } : r)),
  };
}

export function removeRelationship(doc: ModelDocument, id: string): ModelDocument {
  return { ...doc, relationships: doc.relationships.filter((r) => r.id !== id) };
}

export function addNote(doc: ModelDocument, at: { x: number; y: number }): [ModelDocument, string] {
  const note: ModelNote = { id: newId(), text: '', ...at, width: 200, color: '#fef3c7' };
  return [{ ...doc, notes: [...doc.notes, note] }, note.id];
}

export function updateNote(
  doc: ModelDocument,
  id: string,
  patch: Partial<ModelNote>,
): ModelDocument {
  return { ...doc, notes: doc.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

export function removeNote(doc: ModelDocument, id: string): ModelDocument {
  return { ...doc, notes: doc.notes.filter((n) => n.id !== id) };
}

/** A free spot to the right of the diagram for a new element. */
export function nextPosition(doc: ModelDocument): { x: number; y: number } {
  if (!doc.entities.length && !doc.notes.length) return { x: 40, y: 40 };
  const right = Math.max(
    ...doc.entities.map((e) => e.x + ENTITY_WIDTH),
    ...doc.notes.map((n) => n.x + (n.width ?? 200)),
  );
  return { x: right + 60, y: 40 };
}

export const entityBox = (e: ModelEntity) => ({ width: ENTITY_WIDTH, height: entityHeight(e) });
