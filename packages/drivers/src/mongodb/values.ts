import { BSON } from 'mongodb';
import { mongoType } from '@dbstudio/shared';

const { EJSON } = BSON;
type Doc = Record<string, unknown>;

const isObj = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Extended JSON from the client → BSON. Plain whole numbers become int32 (or int64). */
export const toBson = (v: Doc): BSON.Document =>
  EJSON.deserialize(v as BSON.Document, { relaxed: false }) as BSON.Document;

/** BSON → canonical Extended JSON: every type is spelled out. */
export const canonical = (v: unknown): unknown =>
  EJSON.serialize(v as BSON.Document, { relaxed: false });

/** Canonical → readable: plain numbers and ISO dates, except where that would lose digits. */
export function relax(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(relax);
  if (!isObj(v)) return v;
  const keys = Object.keys(v);
  if (keys.length === 1) {
    const x = v[keys[0]!];
    switch (keys[0]) {
      case '$numberInt':
        return Number(x);
      case '$numberDouble':
        return Number.isFinite(Number(x)) && x !== '-0.0' ? Number(x) : v;
      case '$numberLong':
        return Number.isSafeInteger(Number(x)) ? Number(x) : v;
      case '$date': {
        const ms = Number((x as { $numberLong?: string }).$numberLong ?? NaN);
        const d = new Date(ms);
        // Years outside 1–9999 have no plain ISO form.
        return Number.isNaN(d.getTime()) || ms < -62135596800000 || ms > 253402300799999
          ? v
          : { $date: d.toISOString() };
      }
      case '$oid':
      case '$numberDecimal':
      case '$binary':
      case '$regularExpression':
      case '$timestamp':
        return v;
    }
  }
  return mapValues(v, relax);
}

function mapValues(v: Doc, fn: (x: unknown, k: string) => unknown): Doc {
  const out: Doc = {};
  for (const [k, x] of Object.entries(v))
    Object.defineProperty(out, k, {
      value: fn(x, k),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  return out;
}

/** Keep the stored numeric type of an edited value: 5.0 → 6 stays a double, a long stays a long. */
export function keepTypes(next: unknown, stored: unknown): unknown {
  if (typeof next === 'number' && isObj(stored)) {
    if ('$numberDouble' in stored) return { $numberDouble: String(next) };
    if ('$numberLong' in stored && Number.isInteger(next)) return { $numberLong: String(next) };
    return next;
  }
  if (Array.isArray(next) && Array.isArray(stored))
    return next.map((x, i) => keepTypes(x, stored[i]));
  if (isObj(next) && isObj(stored)) return mapValues(next, (x, k) => keepTypes(x, stored[k]));
  return next;
}

/** Same value, whatever the key order of wrappers. Field order inside documents matters to BSON. */
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface FieldChanges {
  set: Doc;
  unset: string[];
  /** Names that update operators cannot address: the whole document is replaced. */
  replace: boolean;
}

export function changedFields(before: Doc, after: Doc): FieldChanges {
  const set: Doc = {};
  for (const [k, v] of Object.entries(after)) if (!same(v, before[k])) set[k] = v;
  const unset = Object.keys(before).filter((k) => !Object.hasOwn(after, k));
  const odd = [...Object.keys(set), ...unset].some((k) => !k || /[.$]|^__proto__$/.test(k));
  return { set, unset, replace: odd };
}

/** Counts how often each field occurs, and with which types. */
export class FieldCounter {
  readonly #fields = new Map<
    string,
    { count: number; types: Map<string, number>; examples: Set<string> }
  >();

  add(doc: Doc): void {
    const seen = new Set<string>();
    this.#walk(doc, '', seen, 0);
    for (const p of seen) this.#fields.get(p)!.count++;
  }

  #walk(v: Doc, prefix: string, seen: Set<string>, depth: number): void {
    for (const [k, x] of Object.entries(v)) this.#value(x, prefix + k, seen, depth);
  }

  #value(x: unknown, path: string, seen: Set<string>, depth: number): void {
    let f = this.#fields.get(path);
    if (!f) {
      // Documents keyed by id would otherwise create a field per document.
      if (this.#fields.size >= 2000) return;
      f = { count: 0, types: new Map(), examples: new Set() };
      this.#fields.set(path, f);
    }
    seen.add(path);
    const r = relax(x);
    const type = isObj(x) && '$numberInt' in x ? 'Int32' : (numberType(x) ?? mongoType(x));
    f.types.set(type, (f.types.get(type) ?? 0) + 1);
    if (f.examples.size < 3 && type !== 'Object' && type !== 'Array' && type !== 'Null')
      f.examples.add((typeof r === 'string' ? r : JSON.stringify(r)).slice(0, 60));
    if (depth >= 6) return;
    if (type === 'Array')
      for (const item of (x as unknown[]).slice(0, 20))
        this.#value(item, `${path}[]`, seen, depth + 1);
    else if (type === 'Object') this.#walk(x as Doc, `${path}.`, seen, depth + 1);
  }

  result() {
    return [...this.#fields].map(([path, f]) => ({
      path,
      count: f.count,
      types: [...f.types]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count),
      examples: [...f.examples],
    }));
  }
}

function numberType(x: unknown): string | undefined {
  if (!isObj(x)) return undefined;
  return '$numberDouble' in x ? 'Double' : '$numberLong' in x ? 'Long' : undefined;
}
