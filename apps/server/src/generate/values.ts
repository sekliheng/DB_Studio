import { base, en, Faker } from '@faker-js/faker';
import { toGeneric, type GenericKind } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type ColumnDef,
  type ColumnGenerator,
  type Engine,
  type WriteValue,
} from '@dbstudio/shared';
import { HttpError } from '../errors.js';

/** Values of a referenced table, sampled once per job (rows of the referenced columns). */
export interface RefPool {
  columns: string[];
  rows: unknown[][];
}

export interface GenColumn {
  def: ColumnDef;
  gen: ColumnGenerator;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const isoDate = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const isoTime = (d: Date) =>
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

const bad = (message: string) => new HttpError(400, ERROR_CODES.VALIDATION, message);

function parseDay(s: string | undefined, fallback: Date): Date {
  if (!s) return fallback;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  if (Number.isNaN(d.getTime())) throw bad(`"${s}" is not a date`);
  return d;
}

const refKey = (g: ColumnGenerator) => `${g.refSchema ?? ''}.${g.refTable ?? ''}`;

/**
 * Makes rows for one table. Deterministic for a given seed. Unique columns retry, then give up
 * with a readable error instead of producing duplicates.
 */
export class RowFactory {
  readonly names: string[];
  readonly #f: Faker;
  readonly #cols: { name: string; kind: GenericKind; length?: number; make: () => WriteValue }[];
  readonly #seen = new Map<string, Set<string>>();
  readonly #refs: Map<string, RefPool>;
  readonly #placeholders: boolean;
  #refRow = new Map<string, unknown[]>();
  #row = 0;

  constructor(
    engine: Engine,
    columns: GenColumn[],
    opts: {
      seed?: number;
      refs: Map<string, RefPool>;
      sequenceStart: Map<string, number>;
      /** Previews: show a placeholder when the referenced table has no rows yet. */
      placeholders?: boolean;
      /** Values already in unique columns, so a second run does not collide with the first. */
      existing?: Map<string, Set<string>>;
    },
  ) {
    this.#placeholders = opts.placeholders ?? false;
    this.#f = new Faker({ locale: [en, base], seed: opts.seed });
    this.#refs = opts.refs;
    const active = columns.filter((c) => c.gen.kind !== 'skip');
    this.names = active.map((c) => c.def.name);
    this.#cols = active.map((c) => {
      const { kind, length } = toGeneric(engine, c.def);
      return {
        name: c.def.name,
        kind,
        length,
        make: this.#maker(c, kind, opts.sequenceStart.get(c.def.name)),
      };
    });
    for (const c of active)
      if (c.gen.unique) this.#seen.set(c.def.name, new Set(opts.existing?.get(c.def.name)));
  }

  #maker(c: GenColumn, kind: GenericKind, seqStart: number | undefined): () => WriteValue {
    const f = this.#f;
    const g = c.gen;
    const nullRate = c.def.nullable ? (g.nullRate ?? 0) : 0;
    const inner = this.#base(c, kind, seqStart);
    if (!nullRate) return inner;
    return () => (f.number.float({ min: 0, max: 1 }) < nullRate ? null : inner());
  }

  #base(c: GenColumn, kind: GenericKind, seqStart: number | undefined): () => WriteValue {
    const f = this.#f;
    const g = c.gen;
    const int = kind.startsWith('int');
    switch (g.kind) {
      case 'null':
        return () => null;
      case 'fixed':
        return () => g.value ?? null;
      case 'sequence': {
        const start = g.start ?? seqStart ?? 1;
        const step = g.step ?? 1;
        return () => start + (this.#row - 1) * step;
      }
      case 'integer': {
        const min = Math.ceil(g.min ?? 1);
        const max = Math.floor(g.max ?? 1000);
        if (max < min) throw bad(`${c.def.name}: the maximum is below the minimum`);
        return () => f.number.int({ min, max });
      }
      case 'decimal': {
        const min = g.min ?? 0;
        const max = g.max ?? 1000;
        const d = g.decimals ?? 2;
        if (max < min) throw bad(`${c.def.name}: the maximum is below the minimum`);
        return () => Number(f.number.float({ min, max, fractionDigits: d }).toFixed(d));
      }
      case 'boolean':
        return () => (int ? (f.datatype.boolean() ? 1 : 0) : f.datatype.boolean());
      case 'date':
      case 'datetime':
      case 'time': {
        const from = parseDay(g.from, new Date(Date.UTC(2020, 0, 1)));
        const to = parseDay(g.to, new Date());
        if (to < from) throw bad(`${c.def.name}: the end date is before the start date`);
        return () => {
          const d = f.date.between({ from, to });
          if (g.kind === 'date') return isoDate(d);
          if (g.kind === 'time') return isoTime(d);
          return `${isoDate(d)} ${isoTime(d)}`;
        };
      }
      case 'uuid':
        return () => f.string.uuid();
      case 'firstName':
        return () => f.person.firstName();
      case 'lastName':
        return () => f.person.lastName();
      case 'fullName':
        return () => f.person.fullName();
      case 'email':
        // Row number keeps unique e-mails possible for large row counts.
        return () =>
          (g.unique
            ? `${f.internet.username()}.${this.#row}@example.com`
            : f.internet.email({ provider: 'example.com' })
          ).toLowerCase();
      case 'username':
        return () => f.internet.username();
      case 'phone':
        return () => f.phone.number();
      case 'company':
        return () => f.company.name();
      case 'jobTitle':
        return () => f.person.jobTitle();
      case 'street':
        return () => f.location.streetAddress();
      case 'city':
        return () => f.location.city();
      case 'state':
        return () => f.location.state();
      case 'country':
        return () => f.location.country();
      case 'postalCode':
        return () => f.location.zipCode();
      case 'url':
        return () => f.internet.url();
      case 'ipv4':
        return () => f.internet.ipv4();
      case 'color':
        return () => f.color.human();
      case 'product':
        return () => f.commerce.productName();
      case 'word':
        return () => f.lorem.word();
      case 'words':
        return () => f.lorem.words(g.count ?? 3);
      case 'sentence':
        return () => f.lorem.sentence(g.count ?? 8);
      case 'paragraph':
        return () => f.lorem.paragraph(g.count ?? 3);
      case 'regex': {
        if (!g.pattern) throw bad(`${c.def.name}: enter a pattern`);
        let re: RegExp;
        try {
          re = new RegExp(g.pattern);
        } catch {
          throw bad(`${c.def.name}: "${g.pattern}" is not a valid pattern`);
        }
        return () => f.helpers.fromRegExp(re);
      }
      case 'list': {
        const values = g.values ?? [];
        if (!values.length) throw bad(`${c.def.name}: enter at least one value`);
        const w = g.weights;
        if (w && w.length === values.length && w.some((x) => x > 0)) {
          const weighted = values.map((value, i) => ({ value, weight: w[i]! }));
          return () => f.helpers.weightedArrayElement(weighted);
        }
        return () => f.helpers.arrayElement(values);
      }
      case 'json':
        return () =>
          JSON.stringify({
            id: f.string.uuid(),
            name: f.person.fullName(),
            score: f.number.int(100),
          });
      case 'reference': {
        const key = refKey(g);
        const pool = this.#refs.get(key);
        const i = pool?.columns.indexOf(g.refColumn ?? '') ?? -1;
        if (!pool || i < 0) throw bad(`${c.def.name}: the referenced column was not loaded`);
        if (!pool.rows.length && this.#placeholders) return () => `‹${g.refTable}.${g.refColumn}›`;
        if (!pool.rows.length)
          throw bad(`${c.def.name}: ${g.refTable} has no rows to reference; generate it first`);
        return () => {
          let row = this.#refRow.get(key);
          if (!row) {
            row = f.helpers.arrayElement(pool.rows);
            this.#refRow.set(key, row);
          }
          return row[i] as WriteValue;
        };
      }
      case 'skip':
        return () => ({ $default: true });
    }
  }

  /** The next row, in `names` order. */
  next(): WriteValue[] {
    this.#row++;
    // All columns of one reference share a referenced row (composite foreign keys).
    this.#refRow = new Map();
    return this.#cols.map((c) => {
      const seen = this.#seen.get(c.name);
      for (let attempt = 0; ; attempt++) {
        let v = c.make();
        if (typeof v === 'string' && c.length && v.length > c.length) v = v.slice(0, c.length);
        if (
          typeof v === 'number' &&
          (c.kind === 'char' || c.kind === 'varchar' || c.kind === 'text')
        )
          v = String(v);
        if (!seen || v === null) return v;
        const k = String(v);
        if (!seen.has(k)) {
          seen.add(k);
          return v;
        }
        if (attempt >= 50)
          throw bad(
            `Could not make a new unique value for "${c.name}" after ${seen.size} rows; widen its range or pattern`,
          );
      }
    });
  }
}

/** Reference groups a table needs: table key → referenced columns. */
export function referenceGroups(
  columns: GenColumn[],
): Map<string, { schema?: string; table: string; columns: string[] }> {
  const out = new Map<string, { schema?: string; table: string; columns: string[] }>();
  for (const { gen } of columns) {
    if (gen.kind !== 'reference') continue;
    if (!gen.refTable || !gen.refColumn) throw bad('Choose the referenced table and column');
    const key = refKey(gen);
    const g = out.get(key) ?? { schema: gen.refSchema, table: gen.refTable, columns: [] };
    if (!g.columns.includes(gen.refColumn)) g.columns.push(gen.refColumn);
    out.set(key, g);
  }
  return out;
}
