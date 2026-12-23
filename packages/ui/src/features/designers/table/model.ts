import type { ColumnDef, Engine, TableStructure } from '@dbstudio/shared';

/** A designer column remembers the name it had in the database, so renames become ALTERs. */
export interface DraftColumn extends ColumnDef {
  _orig?: string;
}

export interface TableDraft extends Omit<TableStructure, 'columns'> {
  columns: DraftColumn[];
}

export const isMysqlFamily = (e: Engine | undefined) => e === 'mysql' || e === 'mariadb';
/** SQLite: no index methods, no comments, both stored and virtual generated columns. */
export const isSqlite = (e: Engine | undefined) => e === 'sqlite';

export function emptyTable(
  path: { database?: string; schema?: string },
  engine?: Engine,
): TableDraft {
  const mysql = isMysqlFamily(engine);
  return {
    ...path,
    name: '',
    columns: [
      {
        name: 'id',
        dataType: mysql ? 'int' : 'integer',
        nullable: false,
        autoIncrement: mysql || undefined,
        // SQLite: an INTEGER PRIMARY KEY numbers new rows by itself.
        identity: mysql || isSqlite(engine) ? undefined : 'byDefault',
      },
    ],
    primaryKey: { columns: ['id'] },
    indexes: [],
    foreignKeys: [],
    uniques: [],
    checks: [],
    triggers: [],
    options: mysql ? { engine: 'InnoDB' } : {},
  };
}

export function toDraft(t: TableStructure): TableDraft {
  return { ...t, columns: t.columns.map((c) => ({ ...c, _orig: c.name })) };
}

/** Strip designer-only fields; return the structure and the column renames. */
export function fromDraft(d: TableDraft): {
  table: TableStructure;
  renamedColumns: Record<string, string>;
} {
  const renamedColumns: Record<string, string> = {};
  const columns = d.columns.map(({ _orig, ...c }) => {
    if (_orig && _orig !== c.name) renamedColumns[_orig] = c.name;
    return c;
  });
  const table: TableStructure = {
    ...d,
    columns,
    primaryKey: d.primaryKey?.columns.length ? d.primaryKey : undefined,
  };
  return { table, renamedColumns };
}

/** Rename a column everywhere the draft refers to it (keys, indexes, foreign keys). */
export function renameColumn(d: TableDraft, index: number, name: string): TableDraft {
  const old = d.columns[index]?.name;
  if (old == null) return d;
  const ren = (n: string) => (n === old ? name : n);
  return {
    ...d,
    columns: d.columns.map((c, i) => (i === index ? { ...c, name } : c)),
    primaryKey: d.primaryKey && { ...d.primaryKey, columns: d.primaryKey.columns.map(ren) },
    indexes: d.indexes.map((x) => ({
      ...x,
      columns: x.columns.map((c) => ({ ...c, name: ren(c.name) })),
    })),
    uniques: d.uniques.map((x) => ({
      ...x,
      columns: x.columns.map((c) => ({ ...c, name: ren(c.name) })),
    })),
    foreignKeys: d.foreignKeys.map((f) => ({ ...f, columns: f.columns.map(ren) })),
  };
}

/** Problems that would make the generated DDL invalid; shown inline and block saving. */
export function validateTable(t: TableStructure): string[] {
  const errs: string[] = [];
  if (!t.name.trim()) errs.push('nameRequired');
  if (!t.columns.length) errs.push('noColumns');
  const names = t.columns.map((c) => c.name.trim().toLowerCase());
  if (names.some((n) => !n)) errs.push('columnNameRequired');
  if (new Set(names).size !== names.length) errs.push('duplicateColumn');
  if (t.columns.some((c) => !c.dataType.trim())) errs.push('typeRequired');
  const known = new Set(t.columns.map((c) => c.name));
  const lists = [
    ...(t.primaryKey ? [t.primaryKey.columns] : []),
    ...t.indexes.map((i) => i.columns.filter((c) => !c.expression).map((c) => c.name)),
    ...t.uniques.map((i) => i.columns.map((c) => c.name)),
    ...t.foreignKeys.map((f) => f.columns),
  ];
  if (lists.some((l) => l.some((c) => !known.has(c)))) errs.push('unknownColumn');
  if ([...t.indexes, ...t.uniques, ...t.foreignKeys, ...t.checks].some((x) => !x.name.trim()))
    errs.push('constraintNameRequired');
  if (t.foreignKeys.some((f) => !f.refTable || f.refColumns.length !== f.columns.length))
    errs.push('fkColumns');
  return errs;
}

/** Types that take a length / precision. */
export const SIZED =
  /^(var)?char|binary|varbinary|bit|varbit|decimal|numeric|float|double|time|timestamp|datetime/i;
export const SCALED = /^(decimal|numeric)$/i;
