import type {
  ColumnDef,
  FilterCondition,
  FilterNode,
  RowChange,
  SortSpec,
  TableTarget,
  WriteValue,
} from '@dbstudio/shared';
import { DriverError } from './errors.js';

/**
 * Engine hooks for building data-viewer SQL. Each driver supplies one; the builders below are
 * shared. Every value is rendered as a literal so the SQL Preview shows exactly what runs.
 */
export interface DmlDialect {
  quoteIdent(name: string): string;
  qualify(t: TableTarget): string;
  /** A string literal, escaped for this engine. */
  string(v: string): string;
  binary(base64: string): string;
  boolean(v: boolean): string;
  /** Array value for an array-typed column (PostgreSQL); undefined = store as JSON text. */
  array?(v: unknown[], column?: ColumnDef): string | undefined;
  /** Cast a column to text for LIKE matching. */
  asText(columnSql: string): string;
  /** Case-insensitive LIKE operator. */
  ilike: string;
  /** Clause appended to UPDATE/DELETE by key, e.g. MySQL `LIMIT 1`. */
  singleRowSuffix?: string;
  /** `INSERT` with no values (`columns`: the table's columns, when known). */
  insertDefaults(table: string, columns?: ColumnDef[]): string;
  /** Case-sensitive LIKE engines (Oracle): compare UPPER() of both sides instead of `ilike`. */
  foldCase?: boolean;
  /**
   * Engines without a DEFAULT keyword in VALUES/SET (SQLite): the column's default expression.
   * Inserts then leave such columns out instead.
   */
  defaultExpression?(column?: ColumnDef): string;
  /** Engines without a default LIKE escape character (SQLite, SQL Server, Oracle) need `ESCAPE '\'`. */
  likeEscape?: boolean;
  /**
   * Paging clause after ORDER BY (`order` is '' when unsorted); default `LIMIT n OFFSET m`.
   * SQL Server and Oracle use OFFSET … FETCH.
   */
  page?(order: string, offset: number, limit: number): string;
  /** Row limits use `SELECT TOP n` (SQL Server) rather than a trailing clause. */
  top?: boolean;
  /** Most rows one multi-row INSERT may carry (SQL Server: 1000). Default 500. */
  maxInsertRows?: number;
  /** Multi-row INSERT for engines without `VALUES (…), (…)` (Oracle: INSERT ALL). */
  insertRows?(
    target: string,
    columns: string,
    rows: string[],
    defs: (ColumnDef | undefined)[],
  ): string | undefined;
  /** Statements around inserts that give identity columns explicit values (SQL Server). */
  identityInsert?(target: string, on: boolean): string;
  /** After a bulk load with explicit key values: move identity/serial counters past them. */
  afterLoad?(table: TableTarget, columns: ColumnDef[]): string[];
}

export interface SelectPageInput {
  table: TableTarget;
  filter?: FilterNode;
  where?: string;
  sort: SortSpec[];
  /** Columns appended to ORDER BY so paging is stable (usually the primary key). */
  tiebreak?: string[];
  offset: number;
  limit: number;
}

export function literal(d: DmlDialect, v: WriteValue, column?: ColumnDef): string {
  if (v === null) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : d.string(String(v));
  if (typeof v === 'boolean') return d.boolean(v);
  if (typeof v === 'string') return d.string(v);
  if (Array.isArray(v)) return d.array?.(v, column) ?? d.string(JSON.stringify(v));
  if ('$default' in v && v.$default === true) return d.defaultExpression?.(column) ?? 'DEFAULT';
  if ('$binary' in v && typeof v.$binary === 'string') return d.binary(v.$binary);
  return d.string(JSON.stringify(v));
}

/** Escape LIKE wildcards with backslash (made the escape character with ESCAPE where needed). */
function likeText(v: string): string {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function conditionSql(d: DmlDialect, c: FilterCondition): string | undefined {
  const col = d.quoteIdent(c.column);
  const v = c.value ?? '';
  const like = (pattern: string, not = false) => {
    const text = d.foldCase ? `UPPER(${d.asText(col)})` : d.asText(col);
    const pat = d.foldCase ? `UPPER(${d.string(pattern)})` : d.string(pattern);
    return `${text} ${not ? 'NOT ' : ''}${d.ilike} ${pat}${d.likeEscape ? " ESCAPE '\\'" : ''}`;
  };
  switch (c.op) {
    case 'eq':
      return `${col} = ${d.string(v)}`;
    case 'ne':
      return `${col} <> ${d.string(v)}`;
    case 'lt':
      return `${col} < ${d.string(v)}`;
    case 'le':
      return `${col} <= ${d.string(v)}`;
    case 'gt':
      return `${col} > ${d.string(v)}`;
    case 'ge':
      return `${col} >= ${d.string(v)}`;
    case 'contains':
      return like(`%${likeText(v)}%`);
    case 'notContains':
      return like(`%${likeText(v)}%`, true);
    case 'startsWith':
      return like(`${likeText(v)}%`);
    case 'endsWith':
      return like(`%${likeText(v)}`);
    case 'between':
      return `${col} BETWEEN ${d.string(v)} AND ${d.string(c.value2 ?? '')}`;
    case 'in':
    case 'notIn': {
      const vals = c.values ?? [];
      if (!vals.length) return c.op === 'in' ? '1 = 0' : undefined;
      return `${col} ${c.op === 'in' ? 'IN' : 'NOT IN'} (${vals.map((x) => d.string(x)).join(', ')})`;
    }
    case 'isNull':
      return `${col} IS NULL`;
    case 'isNotNull':
      return `${col} IS NOT NULL`;
    case 'isEmpty':
      return `${d.asText(col)} = ''`;
    case 'isNotEmpty':
      return `${d.asText(col)} <> ''`;
  }
}

/** SQL for a filter tree, or undefined when nothing is enabled. */
export function filterSql(d: DmlDialect, node: FilterNode | undefined): string | undefined {
  if (!node || node.enabled === false) return undefined;
  if (node.kind === 'cond') return conditionSql(d, node);
  const parts = node.children.map((c) => filterSql(d, c)).filter((s): s is string => Boolean(s));
  if (!parts.length) return undefined;
  if (parts.length === 1) return parts[0];
  return parts.map((p) => `(${p})`).join(node.op === 'or' ? ' OR ' : ' AND ');
}

export function whereClause(d: DmlDialect, filter?: FilterNode, raw?: string): string {
  const parts = [filterSql(d, filter), raw?.trim() || undefined].filter(Boolean) as string[];
  if (!parts.length) return '';
  return ` WHERE ${parts.length === 1 ? parts[0] : parts.map((p) => `(${p})`).join(' AND ')}`;
}

export function buildSelectPage(d: DmlDialect, q: SelectPageInput): string {
  const order = [...q.sort];
  for (const c of q.tiebreak ?? [])
    if (!order.some((s) => s.column === c)) order.push({ column: c, dir: 'asc' });
  const orderSql = order.length
    ? ` ORDER BY ${order.map((s) => `${d.quoteIdent(s.column)}${s.dir === 'desc' ? ' DESC' : ''}`).join(', ')}`
    : '';
  // One extra row tells the caller whether another page exists.
  const paging = d.page
    ? d.page(orderSql, q.offset, q.limit + 1)
    : `${orderSql} LIMIT ${q.limit + 1}${q.offset ? ` OFFSET ${q.offset}` : ''}`;
  return `SELECT * FROM ${d.qualify(q.table)}${whereClause(d, q.filter, q.where)}${paging}`;
}

export function buildCount(
  d: DmlDialect,
  q: { table: TableTarget; filter?: FilterNode; where?: string },
): string {
  return `SELECT COUNT(*) AS n FROM ${d.qualify(q.table)}${whereClause(d, q.filter, q.where)}`;
}

function keyCondition(
  d: DmlDialect,
  key: Record<string, WriteValue>,
  cols: Map<string, ColumnDef>,
) {
  const entries = Object.entries(key);
  if (!entries.length)
    throw new DriverError({ message: 'A row key is required to update or delete a row' });
  return entries
    .map(([k, v]) =>
      v === null
        ? `${d.quoteIdent(k)} IS NULL`
        : `${d.quoteIdent(k)} = ${literal(d, v, cols.get(k))}`,
    )
    .join(' AND ');
}

/** INSERT / UPDATE / DELETE statements for a batch of grid edits, in order. */
export function buildRowChanges(
  d: DmlDialect,
  table: TableTarget,
  changes: RowChange[],
  columns: ColumnDef[] = [],
): string[] {
  const cols = new Map(columns.map((c) => [c.name, c]));
  const target = d.qualify(table);
  const suffix = d.singleRowSuffix ? ` ${d.singleRowSuffix}` : '';
  return changes.flatMap((ch) => {
    switch (ch.kind) {
      case 'insert': {
        const isDefault = (v: WriteValue) =>
          typeof v === 'object' && v !== null && '$default' in v && Boolean(d.defaultExpression);
        const entries = Object.entries(ch.values).filter(([, v]) => !isDefault(v));
        if (!entries.length) return [d.insertDefaults(target, columns)];
        return [
          `INSERT INTO ${target} (${entries.map(([k]) => d.quoteIdent(k)).join(', ')}) VALUES (${entries
            .map(([k, v]) => literal(d, v, cols.get(k)))
            .join(', ')})`,
        ];
      }
      case 'update': {
        const entries = Object.entries(ch.values);
        if (!entries.length) return [];
        return [
          `UPDATE ${target} SET ${entries
            .map(([k, v]) => `${d.quoteIdent(k)} = ${literal(d, v, cols.get(k))}`)
            .join(', ')} WHERE ${keyCondition(d, ch.key, cols)}${suffix}`,
        ];
      }
      case 'delete':
        return [`DELETE FROM ${target} WHERE ${keyCondition(d, ch.key, cols)}${suffix}`];
    }
  });
}

export interface SelectInput {
  table: TableTarget;
  /** Columns to read; all when omitted. */
  columns?: string[];
  filter?: FilterNode;
  where?: string;
  sort?: SortSpec[];
}

/** An unpaged SELECT for streaming a whole table (export, transfer). */
export function buildSelect(d: DmlDialect, q: SelectInput): string {
  const cols = q.columns?.length ? q.columns.map((c) => d.quoteIdent(c)).join(', ') : '*';
  const order = q.sort?.length
    ? ` ORDER BY ${q.sort.map((s) => `${d.quoteIdent(s.column)}${s.dir === 'desc' ? ' DESC' : ''}`).join(', ')}`
    : '';
  return `SELECT ${cols} FROM ${d.qualify(q.table)}${whereClause(d, q.filter, q.where)}${order}`;
}

/**
 * Multi-row INSERT statements for a bulk load, `maxInsertRows` rows each. `columns` are the
 * target's column definitions for the named columns (identity handling and value rendering).
 */
export function buildInsertRows(
  d: DmlDialect,
  table: TableTarget,
  names: string[],
  rows: WriteValue[][],
  columns: ColumnDef[] = [],
): string[] {
  if (!rows.length) return [];
  const cols = new Map(columns.map((c) => [c.name, c]));
  const defs = names.map((n) => cols.get(n));
  const target = d.qualify(table);
  const list = `(${names.map((n) => d.quoteIdent(n)).join(', ')})`;
  const size = Math.max(1, d.maxInsertRows ?? 500);
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += size) {
    const values = rows
      .slice(i, i + size)
      .map((r) => `(${r.map((v, j) => literal(d, v, defs[j])).join(', ')})`);
    out.push(
      d.insertRows?.(target, list, values, defs) ??
        `INSERT INTO ${target} ${list} VALUES ${values.join(',\n  ')}`,
    );
  }
  const identity = d.identityInsert && defs.some((c) => c?.identity || c?.autoIncrement);
  return identity
    ? [d.identityInsert!(target, true), ...out, d.identityInsert!(target, false)]
    : out;
}

export function buildDeleteAll(d: DmlDialect, table: TableTarget): string {
  return `DELETE FROM ${d.qualify(table)}`;
}
