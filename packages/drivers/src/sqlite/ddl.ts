import { NotSupportedError } from '../common/errors.js';
import { diffTables, type TableDelta } from '../common/table-diff.js';
import { typeWithSize } from '../common/sql.js';
import type {
  ColumnDef,
  ForeignKeyDef,
  IndexDef,
  ObjectPath,
  ObjectRef,
  TableDdlGenerator,
  TableDiff,
  TableStructure,
  TriggerDef,
} from '../types.js';

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** `main` is the default database, so it is left out to keep scripts portable. */
function qualify(ref: { database?: string; schema?: string; name: string }): string {
  const db = ref.database || ref.schema;
  return db && db !== 'main' ? `${quoteIdent(db)}.${quoteIdent(ref.name)}` : quoteIdent(ref.name);
}

/** Index and trigger names are qualified by database; their table never is. */
const objectName = (path: ObjectPath, name: string) => qualify({ ...path, name });

const SIMPLE_DEFAULT =
  /^(?:NULL|TRUE|FALSE|CURRENT_TIME|CURRENT_DATE|CURRENT_TIMESTAMP|[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?|'(?:[^']|'')*'|X'[0-9a-f]*'|\([\s\S]*\))$/i;

/** SQLite needs parentheses around any default that is not a literal. */
export function defaultSql(v: string): string {
  const t = v.trim();
  return SIMPLE_DEFAULT.test(t) ? t : `(${t})`;
}

function columnSql(c: ColumnDef, inlinePk: boolean): string {
  const parts = [quoteIdent(c.name)];
  const type = typeWithSize({ ...c, dataType: c.dataType.toUpperCase() });
  if (type) parts.push(type);
  if (inlinePk) parts.push('PRIMARY KEY AUTOINCREMENT');
  if (!c.nullable && !inlinePk) parts.push('NOT NULL');
  if (c.collation) parts.push(`COLLATE ${c.collation}`);
  if (c.generated)
    parts.push(
      `GENERATED ALWAYS AS (${c.generated.expression}) ${c.generated.stored ? 'STORED' : 'VIRTUAL'}`,
    );
  else if (c.defaultValue != null && c.defaultValue !== '')
    parts.push(`DEFAULT ${defaultSql(c.defaultValue)}`);
  return parts.join(' ');
}

const colList = (cols: string[]) => cols.map(quoteIdent).join(', ');
const isAutoName = (name: string) => /^sqlite_autoindex_/.test(name);

function fkSql(fk: ForeignKeyDef): string {
  const parts = [
    `FOREIGN KEY (${colList(fk.columns)}) REFERENCES ${quoteIdent(fk.refTable)} (${colList(fk.refColumns)})`,
  ];
  if (fk.onUpdate && fk.onUpdate !== 'NO ACTION') parts.push(`ON UPDATE ${fk.onUpdate}`);
  if (fk.onDelete && fk.onDelete !== 'NO ACTION') parts.push(`ON DELETE ${fk.onDelete}`);
  return parts.join(' ');
}

/** Column definitions and table constraints, without indexes or triggers. */
function createTableOnly(t: TableStructure, name = t.name): string {
  const pk = t.primaryKey?.columns ?? [];
  const inlinePkCol =
    pk.length === 1 ? t.columns.find((c) => c.name === pk[0] && c.autoIncrement) : undefined;
  const lines = t.columns.map((c) => `  ${columnSql(c, c === inlinePkCol)}`);
  if (pk.length && !inlinePkCol)
    lines.push(
      `  ${t.primaryKey?.name ? `CONSTRAINT ${quoteIdent(t.primaryKey.name)} ` : ''}PRIMARY KEY (${colList(pk)})`,
    );
  for (const u of t.uniques)
    lines.push(
      `  ${isAutoName(u.name) ? '' : `CONSTRAINT ${quoteIdent(u.name)} `}UNIQUE (${colList(u.columns.map((c) => c.name))})`,
    );
  for (const c of t.checks)
    lines.push(`  CONSTRAINT ${quoteIdent(c.name)} CHECK (${c.expression})`);
  for (const fk of t.foreignKeys) lines.push(`  ${fkSql(fk)}`);
  const opts = [
    t.options.withoutRowid === 'true' ? 'WITHOUT ROWID' : '',
    t.options.strict === 'true' ? 'STRICT' : '',
  ].filter(Boolean);
  return `CREATE TABLE ${qualify({ ...t, name })} (\n${lines.join(',\n')}\n)${opts.length ? ` ${opts.join(', ')}` : ''}`;
}

function createIndex(table: ObjectPath & { name: string }, i: IndexDef): string {
  const cols = i.columns
    .map(
      (c) =>
        `${c.expression ? c.expression : quoteIdent(c.name)}${c.order === 'desc' ? ' DESC' : ''}`,
    )
    .join(', ');
  const where = i.where ? ` WHERE ${i.where}` : '';
  return `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${objectName(table, i.name)} ON ${quoteIdent(table.name)} (${cols})${where}`;
}

/** Triggers read from the database keep their whole CREATE statement in `body`. */
function createTrigger(table: TableStructure, t: TriggerDef): string {
  if (/^\s*CREATE\s/i.test(t.body)) return t.body.trim().replace(/;\s*$/, '');
  return `CREATE TRIGGER ${objectName(table, t.name)} ${t.timing} ${t.events[0] ?? 'INSERT'} ON ${quoteIdent(table.name)}\nBEGIN\n${t.body.trim()}\nEND`;
}

function buildCreateTable(t: TableStructure): string[] {
  return [
    createTableOnly(t),
    ...t.indexes.map((i) => createIndex(t, i)),
    ...t.triggers.map((tr) => createTrigger(t, tr)),
  ];
}

/** Can SQLite's own ALTER TABLE do this, or does the table need rebuilding? */
export function needsRebuild(d: TableDelta, before: TableStructure): boolean {
  const constrained = new Set([
    ...(before.primaryKey?.columns ?? []),
    ...before.uniques.flatMap((u) => u.columns.map((c) => c.name)),
    ...before.foreignKeys.flatMap((f) => f.columns),
  ]);
  const addable = (c: ColumnDef) =>
    (!c.generated || !c.generated.stored) &&
    (c.nullable || (c.defaultValue != null && c.defaultValue !== '') || Boolean(c.generated)) &&
    !/^\(|CURRENT_/i.test(c.defaultValue?.trim() ?? '');
  return (
    d.orderChanged ||
    d.primaryKey.drop ||
    Boolean(d.primaryKey.add) ||
    d.uniques.drop.length + d.uniques.add.length > 0 ||
    d.foreignKeys.drop.length + d.foreignKeys.add.length > 0 ||
    d.checks.drop.length + d.checks.add.length > 0 ||
    Object.keys(d.changedOptions).length > 0 ||
    d.changedColumns.some(
      (c) => JSON.stringify({ ...c.before, name: 0 }) !== JSON.stringify({ ...c.after, name: 0 }),
    ) ||
    d.droppedColumns.some((c) => constrained.has(c.name) || c.generated) ||
    !d.addedColumns.every(addable)
  );
}

/**
 * The standard SQLite table rebuild: create the new shape under a temporary name, copy the rows,
 * drop the old table and rename. Indexes and triggers are re-created afterwards. Runs inside the
 * designer's transaction; foreign keys are checked at commit.
 */
function rebuild(diff: TableDiff): string[] {
  const { before, after } = diff;
  const renamed = diff.renamedColumns ?? {};
  const oldNameOf = new Map(
    before.columns.map((c) => [renamed[c.name] ?? c.name, c.name] as const),
  );
  const tmp = `_dbs_new_${after.name}`;
  const copied = after.columns
    .filter((c) => !c.generated && oldNameOf.has(c.name))
    .filter((c) => {
      const old = before.columns.find((b) => b.name === oldNameOf.get(c.name));
      return old && !old.generated;
    });
  const out = [
    'PRAGMA defer_foreign_keys = ON',
    'PRAGMA legacy_alter_table = ON',
    createTableOnly(after, tmp),
  ];
  if (copied.length)
    out.push(
      `INSERT INTO ${qualify({ ...after, name: tmp })} (${colList(copied.map((c) => c.name))})\n  SELECT ${colList(copied.map((c) => oldNameOf.get(c.name)!))} FROM ${qualify(before)}`,
    );
  out.push(
    `DROP TABLE ${qualify(before)}`,
    `ALTER TABLE ${qualify({ ...after, name: tmp })} RENAME TO ${quoteIdent(after.name)}`,
    'PRAGMA legacy_alter_table = OFF',
    ...after.indexes.map((i) => createIndex(after, i)),
    ...after.triggers.map((t) => createTrigger(after, t)),
  );
  return out;
}

function buildAlterTable(diff: TableDiff): string[] {
  const { before, after } = diff;
  const d = diffTables(diff);
  if (needsRebuild(d, before)) return rebuild(diff);

  const out: string[] = [];
  let table = qualify(before);
  // Triggers and indexes on columns that change go first.
  for (const t of d.triggers.drop) out.push(`DROP TRIGGER ${objectName(before, t.name)}`);
  for (const i of d.indexes.drop) out.push(`DROP INDEX ${objectName(before, i.name)}`);
  if (d.renamedTable) {
    out.push(`ALTER TABLE ${table} RENAME TO ${quoteIdent(after.name)}`);
    table = qualify(after);
  }
  for (const c of d.changedColumns)
    if (c.renamed)
      out.push(
        `ALTER TABLE ${table} RENAME COLUMN ${quoteIdent(c.before.name)} TO ${quoteIdent(c.after.name)}`,
      );
  for (const c of d.droppedColumns)
    out.push(`ALTER TABLE ${table} DROP COLUMN ${quoteIdent(c.name)}`);
  for (const c of d.addedColumns)
    out.push(`ALTER TABLE ${table} ADD COLUMN ${columnSql(c, false)}`);
  for (const i of d.indexes.add) out.push(createIndex(after, i));
  for (const t of d.triggers.add) out.push(createTrigger(after, t));
  return out;
}

const DROP_KIND: Partial<Record<ObjectRef['type'], string>> = {
  table: 'TABLE',
  view: 'VIEW',
  trigger: 'TRIGGER',
  index: 'INDEX',
};

export const sqliteDdl: TableDdlGenerator = {
  quoteIdent,
  qualify,
  buildCreateTable,
  buildAlterTable,

  buildDrop(ref: ObjectRef, opts: { ifExists?: boolean } = {}): string[] {
    const kind = DROP_KIND[ref.type];
    if (!kind) throw new NotSupportedError(`Dropping a ${ref.type}`, 'sqlite');
    return [`DROP ${kind} ${opts.ifExists ? 'IF EXISTS ' : ''}${qualify(ref)}`];
  },

  buildCreateIndex: (table, index) => [createIndex(table, index)],

  buildRename(ref: ObjectRef, newName: string): string[] {
    if (ref.type !== 'table') throw new NotSupportedError(`Renaming a ${ref.type}`, 'sqlite');
    return [`ALTER TABLE ${qualify(ref)} RENAME TO ${quoteIdent(newName)}`];
  },

  /** SQLite has no TRUNCATE; an unfiltered DELETE uses the same fast path. */
  buildTruncate: (ref: ObjectRef) => [`DELETE FROM ${qualify(ref)}`],
};

export { createTrigger as sqliteTriggerSql, objectName as sqliteObjectName };
