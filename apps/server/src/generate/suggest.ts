import { toGeneric, type GenericKind } from '@dbstudio/drivers';
import type {
  ColumnDef,
  ColumnGenerator,
  Engine,
  GeneratePlanColumn,
  GeneratePlanTable,
  TableStructure,
} from '@dbstudio/shared';

const INT_RANGE: Partial<Record<GenericKind, [number, number]>> = {
  int8: [0, 100],
  int16: [1, 1000],
  int32: [1, 100_000],
  int64: [1, 1_000_000],
};

/** Name-based guesses, tried in order on the lower-case column name. */
const BY_NAME: [RegExp, ColumnGenerator['kind'], Partial<ColumnGenerator>?][] = [
  [/e_?mail/, 'email'],
  [/^(first|given)_?name$|^fname$/, 'firstName'],
  [/^(last|family|sur)_?name$|^lname$|^surname$/, 'lastName'],
  [/^(full_?name|contact_?name|customer_?name|person_?name|display_?name)$/, 'fullName'],
  [/user_?name|^login$|^handle$/, 'username'],
  [/phone|mobile|^tel$|fax/, 'phone'],
  [/compan|organi[sz]ation|^org$|employer/, 'company'],
  [/job|position|^role_?title$/, 'jobTitle'],
  [/street|address/, 'street'],
  [/city|town/, 'city'],
  [/^state$|province|region/, 'state'],
  [/country/, 'country'],
  [/zip|postal|post_?code/, 'postalCode'],
  [/url|website|homepage|link/, 'url'],
  [/^ip(_?addr(ess)?)?$|_ip$/, 'ipv4'],
  [/colou?r/, 'color'],
  [/product|item_?name/, 'product'],
  [/description|comment|notes?$|bio|body|content|summary|text/, 'paragraph'],
  [/title|subject|headline/, 'sentence', { count: 4 }],
  [/^name$|_name$/, 'words', { count: 2 }],
  [/^(code|sku|ref(erence)?)$/, 'regex', { pattern: '[A-Z]{3}-[0-9]{5}' }],
];

function rangeFor(col: ColumnDef, kind: GenericKind): Partial<ColumnGenerator> {
  if (kind === 'decimal' || kind === 'float32' || kind === 'float64') {
    const scale = col.scale ?? 2;
    const whole = col.precision != null ? col.precision - scale : 6;
    const max = Math.min(10 ** Math.max(whole, 0) - 1, 10_000) || 1;
    return { min: 0, max, decimals: Math.min(scale, 4) };
  }
  const [min, max] = INT_RANGE[kind] ?? [1, 1000];
  return { min, max };
}

/** A generator for a column from its type, name and keys. */
export function suggestColumn(
  engine: Engine,
  t: TableStructure,
  col: ColumnDef,
): Omit<GeneratePlanColumn, 'name' | 'dataType' | 'nullable'> {
  if (col.identity || col.autoIncrement) return { note: 'identity', generator: { kind: 'skip' } };
  if (col.generated) return { note: 'generated', generator: { kind: 'skip' } };
  const fk = t.foreignKeys.find((f) => f.columns.includes(col.name));
  if (fk) {
    const refColumn = fk.refColumns[fk.columns.indexOf(col.name)];
    return {
      note: 'foreignKey',
      generator: {
        kind: 'reference',
        refSchema: fk.refSchema ?? t.schema,
        refTable: fk.refTable,
        refColumn,
      },
    };
  }
  const { kind, length } = toGeneric(engine, col);
  const pk = t.primaryKey?.columns ?? [];
  const unique =
    pk.includes(col.name) ||
    t.uniques.some((u) => u.columns.length === 1 && u.columns[0]!.name === col.name) ||
    t.indexes.some((i) => i.unique && i.columns.length === 1 && i.columns[0]!.name === col.name);
  const g = (gen: ColumnGenerator): ReturnType<typeof suggestColumn> => ({
    note: pk.includes(col.name) ? 'primaryKey' : undefined,
    generator: { ...gen, ...(unique ? { unique: true } : {}) },
  });
  if (col.enumValues?.length) return g({ kind: 'list', values: col.enumValues });
  // MySQL booleans are tinyint(1); flag-like names on small integers are booleans too.
  if (
    kind === 'int8' &&
    ((/^tinyint$/i.test(col.dataType) && (col.length === 1 || col.precision === 1)) ||
      /^(is|has|can)_|^(active|enabled|deleted|visible|verified)$/i.test(col.name))
  )
    return g({ kind: 'boolean' });
  if (pk.length === 1 && pk[0] === col.name) {
    if (kind === 'uuid') return g({ kind: 'uuid' });
    if (INT_RANGE[kind] || kind === 'decimal') return g({ kind: 'sequence', step: 1 });
    if (kind === 'char' || kind === 'varchar' || kind === 'text')
      return g({
        kind: 'regex',
        pattern: `[A-Z0-9]{${Math.min(length ?? 10, 12)}}`,
      });
  }
  switch (kind) {
    case 'bool':
      return g({ kind: 'boolean' });
    case 'date':
      return g({ kind: 'date', from: '2020-01-01' });
    case 'datetime':
    case 'timestamptz':
      return g({ kind: 'datetime', from: '2020-01-01' });
    case 'time':
      return g({ kind: 'time' });
    case 'uuid':
      return g({ kind: 'uuid' });
    case 'json':
      return g({ kind: 'json' });
    case 'binary':
    case 'blob':
      return g({ kind: col.nullable ? 'null' : 'skip' });
    case 'char':
    case 'varchar':
    case 'text': {
      const name = col.name.toLowerCase();
      for (const [re, k, extra] of BY_NAME) if (re.test(name)) return g({ kind: k, ...extra });
      if (kind === 'char' && (length ?? 1) <= 3)
        return g({ kind: 'regex', pattern: `[A-Z]{${length ?? 1}}` });
      return g({ kind: kind === 'text' ? 'sentence' : 'words', count: 3 });
    }
    default:
      return g({ kind: kind.startsWith('int') ? 'integer' : 'decimal', ...rangeFor(col, kind) });
  }
}

export function suggestTable(engine: Engine, t: TableStructure): GeneratePlanTable {
  return {
    table: t.name,
    dependsOn: [...new Set(t.foreignKeys.map((f) => f.refTable).filter((r) => r !== t.name))],
    columns: t.columns.map((c) => ({
      name: c.name,
      dataType: c.dataType,
      nullable: c.nullable,
      ...suggestColumn(engine, t, c),
    })),
  };
}

/** Parents before children; cycles keep their given order. */
export function dependencyOrder<T extends { table: string; dependsOn: string[] }>(
  tables: T[],
): T[] {
  const byName = new Map(tables.map((t) => [t.table, t]));
  const out: T[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (t: T) => {
    const s = state.get(t.table);
    if (s) return;
    state.set(t.table, 'visiting');
    for (const d of t.dependsOn) {
      const dep = byName.get(d);
      if (dep && state.get(d) !== 'visiting') visit(dep);
    }
    state.set(t.table, 'done');
    out.push(t);
  };
  tables.forEach(visit);
  return out;
}
