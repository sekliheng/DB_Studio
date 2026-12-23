import {
  getDriver,
  mapColumnType,
  type DatabaseDriver,
  type DriverSession,
} from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type Engine,
  type IndexDef,
  type ModelDocument,
  type ObjectPath,
  type StructureCompareResult,
  type TableStructure,
} from '@dbstudio/shared';
import { compareSchemas, modelTables, reverseModel } from '@dbstudio/sql-tools';
import { HttpError } from '../errors.js';
import { buildPlan, key, type Loaded, type Plan } from '../sync/structure.js';
import { listSyncObjects, readObject, sameFamily } from '../sync/objects.js';

/** Where a model's tables live on its engine: MySQL names a database, others a schema. */
export function modelPath(doc: ModelDocument): ObjectPath {
  if (!doc.schema || doc.engine === 'sqlite') return {};
  return doc.engine === 'mysql' || doc.engine === 'mariadb'
    ? { database: doc.schema }
    : { schema: doc.schema };
}

export function requireModelEngine(doc: ModelDocument, dst: DatabaseDriver): void {
  if (!sameFamily(doc.engine, dst.engine))
    throw new HttpError(
      400,
      ERROR_CODES.VALIDATION,
      `The model is for ${doc.engine} and the connection is ${dst.engine}: convert the model first`,
    );
}

/**
 * What the model leaves unspecified (charset, collation, table options, constraint names, index
 * method and order) is taken from the database table, so only what the model says is compared.
 * MySQL has no unique constraints apart from unique indexes.
 */
export function fillUnspecified(
  model: TableStructure,
  db: TableStructure | undefined,
  engine: Engine,
): TableStructure {
  let t = model;
  if (engine === 'mysql' || engine === 'mariadb')
    t = {
      ...t,
      indexes: [...t.indexes, ...t.uniques.map((u) => ({ ...u, unique: true }))],
      uniques: [],
    };
  if (!db) return t;
  if (engine === 'mysql' || engine === 'mariadb') {
    // MySQL adds an index for each foreign key that has none.
    const auto = db.indexes.filter(
      (i) =>
        !t.indexes.some((x) => x.name.toLowerCase() === i.name.toLowerCase()) &&
        t.foreignKeys.some(
          (fk) =>
            fk.columns.length === i.columns.length &&
            fk.columns.every((c, k) => c.toLowerCase() === i.columns[k]!.name.toLowerCase()),
        ),
    );
    t = { ...t, indexes: [...t.indexes, ...auto] };
  }
  const sameNumber = (a?: string | null, b?: string | null) =>
    a != null &&
    b != null &&
    /^-?[\d.]+$/.test(a) &&
    /^-?[\d.]+$/.test(b) &&
    Number(a) === Number(b);
  const dbCols = new Map(db.columns.map((c) => [c.name.toLowerCase(), c]));
  const fillIndex = (list: IndexDef[], from: IndexDef[]) =>
    list.map((i) => {
      const d = from.find((x) => x.name.toLowerCase() === i.name.toLowerCase());
      if (!d) return i;
      return {
        ...i,
        method: i.method ?? d.method,
        columns: i.columns.map((c, k) => {
          const dc = d.columns[k];
          return dc && dc.name.toLowerCase() === c.name.toLowerCase()
            ? { ...c, order: c.order ?? dc.order }
            : c;
        }),
      };
    });
  return {
    ...t,
    options: { ...db.options, ...t.options },
    primaryKey:
      t.primaryKey && db.primaryKey
        ? { ...t.primaryKey, name: t.primaryKey.name ?? db.primaryKey.name }
        : t.primaryKey,
    columns: t.columns.map((c) => {
      const d = dbCols.get(c.name.toLowerCase());
      if (!d) return c;
      return {
        ...c,
        charset: c.charset ?? d.charset,
        collation: c.collation ?? d.collation,
        // The engine's spelling of an equal number (MySQL stores 0 as 0.00).
        defaultValue: sameNumber(c.defaultValue, d.defaultValue) ? d.defaultValue : c.defaultValue,
      };
    }),
    indexes: fillIndex(t.indexes, [...db.indexes, ...db.uniques]),
    uniques: fillIndex(t.uniques, [...db.uniques, ...db.indexes]),
  };
}

/** The model's tables as structure-sync source objects at `at` (filled from `dbTables`). */
function modelObjects(
  doc: ModelDocument,
  at: ObjectPath,
  dst: DatabaseDriver,
  dbTables: Map<string, Loaded> = new Map(),
): Map<string, Loaded> {
  const out = new Map<string, Loaded>();
  for (const raw of modelTables(doc, at)) {
    const db = dbTables.get(key('table', raw.name))?.body as TableStructure | undefined;
    const t = fillUnspecified(raw, db, dst.engine);
    out.set(key('table', t.name), {
      type: 'table',
      name: t.name,
      body: t,
      ddl: `${dst.buildCreateTable(t).join(';\n')};`,
      ref: { ...at, type: 'table', name: t.name },
    });
  }
  return out;
}

/** Forward engineering: the script that creates every table of the model. */
export function forwardScript(doc: ModelDocument): Plan {
  const dst = getDriver(doc.engine);
  const at = modelPath(doc);
  const srcObjs = modelObjects(doc, at, dst);
  const items = [...srcObjs.values()].map((o) => ({ type: o.type, name: o.name }));
  if (!items.length) return { steps: [], warnings: [], destructive: false };
  return buildPlan({ items, srcObjs, dstObjs: new Map(), from: at, to: at, dst });
}

async function targetTables(
  dst: DatabaseDriver,
  s: DriverSession,
  at: ObjectPath,
  names?: Set<string>,
) {
  const out = new Map<string, Loaded>();
  for (const o of await listSyncObjects(dst, s, at, ['table']))
    if (!names || names.has(o.name))
      out.set(key('table', o.name), await readObject(dst, s, o, { ddl: 'fallback' }));
  return out;
}

/** Model (source) ↔ database schema (target), as a structure comparison. */
export async function compareModel(
  doc: ModelDocument,
  dst: DatabaseDriver,
  s: DriverSession,
  at: ObjectPath,
): Promise<StructureCompareResult> {
  requireModelEngine(doc, dst);
  const dbTables = await targetTables(dst, s, at);
  const a = [...modelObjects(doc, at, dst, dbTables).values()];
  const b = [...dbTables.values()];
  return { items: compareSchemas({ ...at, objects: a }, { ...at, objects: b }), warnings: [] };
}

/** The steps that make the selected target tables match the model. */
export async function modelSyncPlan(
  doc: ModelDocument,
  items: { type: 'table' | string; name: string }[],
  dst: DatabaseDriver,
  s: DriverSession,
  at: ObjectPath,
): Promise<Plan> {
  requireModelEngine(doc, dst);
  const tables = items.filter((i) => i.type === 'table');
  const wanted = new Set(tables.map((i) => i.name));
  const dstObjs = await targetTables(dst, s, at, wanted);
  const srcObjs = new Map(
    [...modelObjects(doc, at, dst, dstObjs)].filter(([, o]) => wanted.has(o.name)),
  );
  const plan = buildPlan({
    items: tables.map((i) => ({ type: 'table' as const, name: i.name })),
    srcObjs,
    dstObjs,
    from: at,
    to: at,
    dst,
  });
  if (tables.length < items.length)
    plan.warnings.push('A model holds only tables; other objects were skipped');
  return plan;
}

/** Reverse engineering: the tables of one schema as a model. */
export async function reverseEngineer(
  d: DatabaseDriver,
  s: DriverSession,
  at: ObjectPath,
  only?: string[],
): Promise<ModelDocument> {
  const wanted = only && new Set(only);
  const tables = [];
  for (const o of await d.listObjects(s, at, 'table'))
    if (!wanted || wanted.has(o.name))
      tables.push(await d.getTableStructure(s, { ...at, name: o.name }));
  return reverseModel(d.engine, tables, at);
}

/** Engine-specific column details that do not carry over to another engine. */
const PORTABLE_NATIVE = new Set(['generated', 'enumValues']);
const portableDefault = (v?: string) =>
  v === undefined || /^(-?\d+(\.\d+)?|'([^']|'')*'|null|true|false)$/i.test(v.trim())
    ? v
    : undefined;

/** MySQL indexes TEXT/BLOB columns only by a prefix: give such index columns a length. */
function withPrefixLengths(doc: ModelDocument): ModelDocument {
  if (doc.engine !== 'mysql' && doc.engine !== 'mariadb') return doc;
  const longType = /text|blob|json/i;
  return {
    ...doc,
    entities: doc.entities.map((e) => {
      const cols = new Map(e.columns.map((c) => [c.id, c]));
      return {
        ...e,
        indexes: e.indexes.map((i) => {
          if (!i.columns.some((id) => longType.test(cols.get(id)?.dataType ?? ''))) return i;
          const columns = i.columns.map((id) => {
            const c = cols.get(id)!;
            return longType.test(c.dataType) ? { name: c.name, length: 255 } : { name: c.name };
          });
          return { ...i, native: { ...i.native, columns } };
        }),
      };
    }),
  };
}

/** The model re-targeted to another engine: column types mapped, native details dropped. */
export function convertModel(doc: ModelDocument, engine: Engine): ModelDocument {
  if (doc.engine === engine) return doc;
  return withPrefixLengths({
    ...doc,
    engine,
    schema: engine === 'sqlite' ? undefined : doc.schema,
    entities: doc.entities.map((e) => ({
      ...e,
      native: e.native?.checks ? { checks: e.native.checks } : undefined,
      indexes: e.indexes.map((i) => ({
        ...i,
        native: i.native?.constraint ? { constraint: true } : undefined,
      })),
      columns: e.columns.map((c) => {
        const mapped = mapColumnType(doc.engine, engine, c);
        const keep = Object.fromEntries(
          Object.entries(c.native ?? {}).filter(
            ([k]) => PORTABLE_NATIVE.has(k) || k === 'uniqueName',
          ),
        );
        if (keep.enumValues && engine !== 'mysql' && engine !== 'mariadb') delete keep.enumValues;
        return {
          ...c,
          dataType: mapped.dataType,
          length: mapped.length,
          precision: mapped.precision,
          scale: mapped.scale,
          defaultValue: portableDefault(c.defaultValue),
          native: Object.keys(keep).length ? keep : undefined,
        };
      }),
    })),
  });
}
