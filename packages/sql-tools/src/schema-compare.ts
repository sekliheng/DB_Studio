import type { SchemaDiffItem, SyncObjectType } from '@dbstudio/shared';

/**
 * Structure comparison: two schema snapshots (tables as `TableStructure`, other objects as their
 * `ObjectDefinition`) are normalized so that location details (schema, database, a schema prefix
 * in SQL text) and whitespace do not count, then matched by type and name.
 */

export interface SnapshotObject {
  type: SyncObjectType;
  name: string;
  /** The parsed structure or definition; undefined when only the DDL could be read. */
  body?: unknown;
  /** Needed when there is no body; otherwise optional (shown when given). */
  ddl: string;
}

export interface SchemaSnapshot {
  database?: string;
  schema?: string;
  objects: SnapshotObject[];
}

/** Keys that describe where an object lives rather than what it is. */
const LOCATION_KEYS = new Set(['schema', 'database']);
/** Keys that change with the data, not the structure (a sequence's current value). */
const VOLATILE_KEYS: Partial<Record<SyncObjectType, Set<string>>> = {
  sequence: new Set(['start']),
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes `schema.` / `"schema".` / `[schema].` / `` `schema`. `` prefixes from SQL text. */
function stripPrefixes(text: string, names: string[]): string {
  let out = text;
  for (const n of names) {
    const e = escapeRe(n);
    out = out.replace(new RegExp(`(?:"${e}"|\\[${e}\\]|\`${e}\`|\\b${e}\\b)\\s*\\.\\s*`, 'gi'), '');
  }
  return out;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * A comparable form of a structure or definition: location keys dropped, references to its own
 * schema made relative, SQL text with whitespace collapsed, undefined and empty values removed.
 */
export function normalizeObject(
  type: SyncObjectType,
  body: unknown,
  at: { schema?: string; database?: string },
): unknown {
  const own = [at.schema, at.database].filter((x): x is string => !!x);
  const volatile = VOLATILE_KEYS[type];
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return squash(stripPrefixes(v, own));
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (LOCATION_KEYS.has(k) || volatile?.has(k)) continue;
        if (k === 'refSchema' && (x === undefined || own.includes(x as string))) continue;
        if (x === undefined || x === null || x === '') continue;
        if (Array.isArray(x) && x.length === 0) continue;
        out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  const out = walk(body) as Record<string, unknown>;
  if (type === 'table' && out && typeof out === 'object') {
    // A table's name is compared by matching, its triggers are compared as objects, and its
    // auto-increment counter follows the data.
    delete out.name;
    delete out.triggers;
    const options = out.options as Record<string, unknown> | undefined;
    if (options) delete options.autoIncrement;
    // Index, constraint and trigger order carries no meaning.
    for (const k of ['indexes', 'uniques', 'foreignKeys', 'checks'])
      if (Array.isArray(out[k]))
        out[k] = (out[k] as { name?: string }[]).toSorted((a, b) =>
          String(a.name ?? '').localeCompare(String(b.name ?? '')),
        );
  }
  return out;
}

const keyOf = (o: { type: string; name: string }) => `${o.type}\u0000${o.name}`;

/** Sort order of a type in the result (and in a deployment script). */
export const SYNC_TYPE_ORDER: Record<SyncObjectType, number> = {
  sequence: 0,
  table: 1,
  view: 2,
  materializedView: 3,
  function: 4,
  procedure: 5,
  trigger: 6,
  event: 7,
};

export function compareSchemas(source: SchemaSnapshot, target: SchemaSnapshot): SchemaDiffItem[] {
  const dst = new Map(target.objects.map((o) => [keyOf(o), o]));
  const seen = new Set<string>();
  const items: SchemaDiffItem[] = [];
  const comparable = (o: SnapshotObject, at: SchemaSnapshot) =>
    JSON.stringify(
      o.body === undefined
        ? squash(
            stripPrefixes(
              o.ddl,
              [at.schema, at.database].filter((x): x is string => !!x),
            ),
          )
        : normalizeObject(o.type, o.body, at),
    );
  for (const s of source.objects) {
    const k = keyOf(s);
    seen.add(k);
    const t = dst.get(k);
    if (!t) {
      items.push({
        type: s.type,
        name: s.name,
        status: 'sourceOnly',
        sourceDdl: s.ddl || undefined,
      });
      continue;
    }
    const same = comparable(s, source) === comparable(t, target);
    items.push({
      type: s.type,
      name: s.name,
      status: same ? 'identical' : 'different',
      sourceDdl: s.ddl || undefined,
      targetDdl: t.ddl || undefined,
    });
  }
  for (const t of target.objects)
    if (!seen.has(keyOf(t)))
      items.push({
        type: t.type,
        name: t.name,
        status: 'targetOnly',
        targetDdl: t.ddl || undefined,
      });
  return items.sort(
    (a, b) => SYNC_TYPE_ORDER[a.type] - SYNC_TYPE_ORDER[b.type] || a.name.localeCompare(b.name),
  );
}
