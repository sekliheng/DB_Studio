import type { DatabaseDriver, DriverSession } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  SYNC_OBJECT_TYPES,
  syncObjectName,
  type Engine,
  type JobEndpoint,
  type ObjectDefinition,
  type ObjectPath,
  type ObjectRef,
  type ObjectSummary,
  type SyncObjectType,
  type TableStructure,
} from '@dbstudio/shared';
import type { SnapshotObject } from '@dbstudio/sql-tools';
import { HttpError } from '../errors.js';

/** Schema objects shared by structure sync and backups: listing, reading and relocating them. */

export const pathOf = (e: JobEndpoint): ObjectPath => ({ database: e.database, schema: e.schema });

/** MySQL and MariaDB share a dialect; other engines only sync with themselves. */
export function sameFamily(a: Engine, b: Engine): boolean {
  const family = (e: Engine) => (e === 'mariadb' ? 'mysql' : e);
  return family(a) === family(b);
}

export function requireSameFamily(a: DatabaseDriver, b: DatabaseDriver): void {
  if (!sameFamily(a.engine, b.engine))
    throw new HttpError(
      422,
      ERROR_CODES.VALIDATION,
      `Structure sync compares databases of the same engine (${a.engine} and ${b.engine} differ); use Data Transfer to copy between engines`,
    );
}

/** The sync types every given driver supports, optionally limited to `wanted`. */
export function syncTypes(drivers: DatabaseDriver[], wanted?: SyncObjectType[]): SyncObjectType[] {
  return SYNC_OBJECT_TYPES.filter(
    (t) =>
      (!wanted || wanted.includes(t)) &&
      drivers.every((d) => d.capabilities.objectTypes.includes(t)),
  );
}

/** Overloaded routines are told apart by their argument types. */
export const displayName = syncObjectName;

export interface ListedObject {
  type: SyncObjectType;
  /** Display name: the name, with the signature for overloaded routines. */
  name: string;
  ref: ObjectRef;
}

export async function listSyncObjects(
  driver: DatabaseDriver,
  session: DriverSession,
  path: ObjectPath,
  types: SyncObjectType[],
): Promise<ListedObject[]> {
  const out: ListedObject[] = [];
  for (const type of types) {
    const list: ObjectSummary[] = await driver.listObjects(session, path, type);
    for (const o of list)
      out.push({ type, name: displayName(o), ref: { ...o, ...path, type } as ObjectRef });
  }
  return out;
}

export type ObjectBody = TableStructure | ObjectDefinition;

/**
 * The structure (tables) or definition (other objects). DDL is slow to read on some engines
 * (Oracle's DBMS_METADATA), so it is read only when asked for, or when it is the only way to
 * compare the object.
 */
export async function readObject(
  driver: DatabaseDriver,
  session: DriverSession,
  o: ListedObject,
  opts: { ddl?: 'always' | 'fallback' } = {},
): Promise<SnapshotObject & { body?: ObjectBody; ref: ObjectRef }> {
  let body: ObjectBody | undefined;
  try {
    body =
      o.type === 'table'
        ? await driver.getTableStructure(session, o.ref)
        : await driver.getDefinition(session, o.ref);
  } catch {
    body = undefined; // compared by DDL text instead
  }
  const wantDdl = opts.ddl === 'always' || (opts.ddl === 'fallback' && body === undefined);
  const ddl = wantDdl ? await driver.getDDL(session, o.ref).catch(() => '') : '';
  return { type: o.type, name: o.name, body, ddl, ref: o.ref };
}

/** One object's DDL, found by its sync type and display name (for the compare view). */
export async function objectDdl(
  driver: DatabaseDriver,
  session: DriverSession,
  path: ObjectPath,
  type: SyncObjectType,
  name: string,
): Promise<string | undefined> {
  const found = (await listSyncObjects(driver, session, path, [type])).find((o) => o.name === name);
  return found ? driver.getDDL(session, found.ref) : undefined;
}

const own = (p: ObjectPath) => p.schema ?? p.database;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Rewrites `from.` qualifiers in SQL text (defaults, view bodies, routine bodies…) to `to.`, or
 * drops them when `to` is empty, keeping the quoting style.
 */
export function relocateText(text: string, from?: string, to?: string): string {
  if (!from || from === to) return text;
  const e = escapeRe(from);
  return text.replace(new RegExp(`("${e}"|\`${e}\`|\\[${e}\\]|\\b${e}\\b)\\s*\\.`, 'g'), (m) => {
    if (!to) return '';
    const q = m[0];
    if (q === '"') return `"${to}".`;
    if (q === '`') return `\`${to}\`.`;
    if (q === '[') return `[${to}].`;
    return `${to}.`;
  });
}

/** Every string in a structure or definition with its own-schema qualifiers relocated. */
function relocateAll<T>(v: T, from: ObjectPath, to: ObjectPath): T {
  const a = own(from);
  const b = own(to);
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') return relocateText(x, a, b);
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object')
      return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  return walk(v) as T;
}

/** A table moved to another location: references to its own schema follow it. */
export function tableAt(t: TableStructure, from: ObjectPath, to: ObjectPath): TableStructure {
  return {
    ...relocateAll(t, from, to),
    database: to.database,
    schema: to.schema,
    foreignKeys: t.foreignKeys.map((fk) => ({
      ...fk,
      refSchema: fk.refSchema === undefined || fk.refSchema === own(from) ? own(to) : fk.refSchema,
    })),
    triggers: [],
  };
}

/** A view, routine, trigger, event or sequence definition moved to another location. */
export function definitionAt(
  def: ObjectDefinition,
  from: ObjectPath,
  to: ObjectPath,
): ObjectDefinition {
  const d = relocateAll(def, from, to);
  const at = { database: to.database, schema: to.schema };
  switch (d.type) {
    case 'view':
    case 'materializedView':
      return { ...d, view: { ...d.view, ...at } };
    case 'function':
    case 'procedure':
      return { ...d, routine: { ...d.routine, ...at } };
    case 'trigger':
      return { ...d, trigger: { ...d.trigger, ...at } };
    case 'event':
      return { ...d, event: { ...d.event, ...at } };
    case 'sequence':
      return { ...d, sequence: { ...d.sequence, ...at } };
  }
}

/** Statements that create (or, with `replace`, replace) a non-table object. */
export function createDefinition(
  driver: DatabaseDriver,
  d: ObjectDefinition,
  replace?: ObjectRef,
  before?: ObjectDefinition,
): string[] {
  switch (d.type) {
    case 'view':
    case 'materializedView':
      return driver.buildCreateView(d.view, { replace });
    case 'function':
    case 'procedure':
      return driver.buildCreateRoutine(d.routine, { replace });
    case 'trigger':
      return driver.buildCreateTrigger(d.trigger, { replace });
    case 'event':
      return driver.buildCreateEvent(d.event, { replace });
    case 'sequence':
      return driver.buildSaveSequence(
        d.sequence,
        before?.type === 'sequence' ? before.sequence : undefined,
      );
  }
}

/**
 * A sequence owned by a table column can only be tied to it once the table exists: it is
 * created without the owner, and `sequenceOwner` ties it afterwards.
 */
export function withoutOwner(d: ObjectDefinition): ObjectDefinition {
  return d.type === 'sequence' && d.sequence.ownedBy
    ? { ...d, sequence: { ...d.sequence, ownedBy: undefined } }
    : d;
}

export function sequenceOwner(driver: DatabaseDriver, d: ObjectDefinition): string[] {
  if (d.type !== 'sequence' || !d.sequence.ownedBy) return [];
  return driver.buildSaveSequence(d.sequence, { ...d.sequence, ownedBy: undefined });
}

/** Parents first, so foreign keys and inserts can follow in order. */
export function orderTables<T extends { name: string; body: TableStructure }>(tables: T[]): T[] {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const out: T[] = [];
  const state = new Set<string>();
  const visit = (t: T) => {
    if (state.has(t.name)) return;
    state.add(t.name);
    for (const fk of t.body.foreignKeys) {
      const dep = byName.get(fk.refTable);
      if (dep && dep !== t) visit(dep);
    }
    out.push(t);
  };
  tables.forEach(visit);
  return out;
}
