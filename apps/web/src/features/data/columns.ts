import type {
  CellValue,
  ColumnDef,
  ForeignKeyDef,
  ResultColumn,
  TableStructure,
  WriteValue,
} from '@dbstudio/shared';

/** A grid column joined with its table definition (when the result comes from one table). */
export interface EditColumn extends ResultColumn {
  /** Position of the column in the result rows. */
  index: number;
  def?: ColumnDef;
  /** Single-column foreign key, for the lookup picker. */
  fk?: ForeignKeyDef;
  /** Generated / computed columns are never written. */
  readOnly: boolean;
}

export function editColumns(columns: ResultColumn[], table?: TableStructure): EditColumn[] {
  const defs = new Map(table?.columns.map((c) => [c.name, c]));
  const fks = new Map(
    table?.foreignKeys.filter((f) => f.columns.length === 1).map((f) => [f.columns[0]!, f]),
  );
  return columns.map((c, index) => {
    const def = defs.get(c.name);
    return { ...c, index, def, fk: fks.get(c.name), readOnly: Boolean(def?.generated) };
  });
}

/**
 * Columns that identify a row for UPDATE/DELETE: the primary key, else the first unique key
 * whose columns are all NOT NULL. Undefined means the table cannot be edited safely.
 */
export function keyColumns(
  table: TableStructure | undefined,
  resultColumns: string[],
): string[] | undefined {
  if (!table) return undefined;
  const has = (cols: string[]) => cols.length > 0 && cols.every((c) => resultColumns.includes(c));
  if (table.primaryKey && has(table.primaryKey.columns)) return table.primaryKey.columns;
  const notNull = new Set(table.columns.filter((c) => !c.nullable).map((c) => c.name));
  for (const u of [...table.uniques, ...table.indexes.filter((i) => i.unique)]) {
    const cols = u.columns.map((c) => c.name);
    if (!u.where && has(cols) && cols.every((c) => notNull.has(c))) return cols;
  }
  return undefined;
}

export function isDefaultMarker(v: unknown): v is { $default: true } {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && '$default' in v);
}

export function isBinary(v: unknown): v is { $binary: string } {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && '$binary' in v);
}

/** Text shown in an inline editor. */
export function toEditText(v: CellValue | WriteValue | undefined): string {
  if (v === null || v === undefined || isDefaultMarker(v)) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (isBinary(v)) return '';
  return JSON.stringify(v);
}

/** Value to store for text typed into an editor; numbers stay numbers so the grid aligns them. */
export function fromEditText(text: string, col: Pick<EditColumn, 'family'>): WriteValue {
  if (col.family === 'number' && text.trim() !== '' && Number.isFinite(Number(text)))
    return Number(text);
  if (col.family === 'boolean') {
    const t = text.trim().toLowerCase();
    if (['true', 't', '1', 'yes'].includes(t)) return true;
    if (['false', 'f', '0', 'no'].includes(t)) return false;
  }
  return text;
}

/** True when a value is better edited in the large editor dialog than inline. */
export function needsDialog(col: EditColumn, v: CellValue | WriteValue | undefined): boolean {
  if (col.family === 'json' || col.family === 'binary') return true;
  if (/(text|clob|blob|json|xml)$/i.test(col.dataType) && col.family !== 'string') return true;
  return typeof v === 'string' && (v.length > 200 || v.includes('\n'));
}
