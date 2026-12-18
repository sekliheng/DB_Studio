import { quoteLiteral } from '../common/sql.js';
import { diffTables } from '../common/table-diff.js';
import type { ForeignKeyDef, TableDiff, TriggerDef } from '../types.js';
import { indexClause, mysqlColumnSql, qualify, quoteIdent } from './ddl.js';

function fkClause(fk: ForeignKeyDef): string {
  let s = `CONSTRAINT ${quoteIdent(fk.name)} FOREIGN KEY (${fk.columns.map(quoteIdent).join(', ')}) REFERENCES ${qualify({ database: fk.refSchema, name: fk.refTable })} (${fk.refColumns.map(quoteIdent).join(', ')})`;
  if (fk.onDelete && fk.onDelete !== 'NO ACTION') s += ` ON DELETE ${fk.onDelete}`;
  if (fk.onUpdate && fk.onUpdate !== 'NO ACTION') s += ` ON UPDATE ${fk.onUpdate}`;
  return s;
}

export function mysqlCreateTrigger(
  table: { database?: string; name: string },
  t: TriggerDef,
): string {
  return `CREATE TRIGGER ${qualify({ database: table.database, name: t.name })} ${t.timing} ${t.events[0] ?? 'INSERT'} ON ${qualify(table)} FOR EACH ROW ${t.body}`;
}

const TABLE_OPTIONS: Record<string, (v: string) => string> = {
  engine: (v) => `ENGINE=${v}`,
  charset: (v) => `DEFAULT CHARSET=${v}`,
  collation: (v) => `COLLATE=${v}`,
  rowFormat: (v) => `ROW_FORMAT=${v.toUpperCase()}`,
  autoIncrement: (v) => `AUTO_INCREMENT=${Number(v)}`,
};

/**
 * ALTER statements for MySQL / MariaDB. Foreign keys are dropped first and added last (they
 * depend on indexes); everything else goes into one ALTER TABLE so the table is rebuilt once.
 */
export function mysqlAlterTable(diff: TableDiff): string[] {
  const d = diffTables(diff);
  const out: string[] = [];
  const table = { database: diff.after.database ?? diff.before.database, name: diff.after.name };
  const t = qualify(table);
  if (d.renamedTable)
    out.push(`RENAME TABLE ${qualify({ ...table, name: d.renamedTable.from })} TO ${t}`);

  if (d.foreignKeys.drop.length)
    out.push(
      `ALTER TABLE ${t}\n  ${d.foreignKeys.drop.map((f) => `DROP FOREIGN KEY ${quoteIdent(f.name)}`).join(',\n  ')}`,
    );
  for (const tr of d.triggers.drop)
    out.push(`DROP TRIGGER ${qualify({ database: table.database, name: tr.name })}`);

  const clauses: string[] = [];
  // Unique indexes may sit in either list; both are plain indexes in MySQL.
  for (const i of [...d.indexes.drop, ...d.uniques.drop])
    clauses.push(`DROP INDEX ${quoteIdent(i.name)}`);
  if (d.primaryKey.drop) clauses.push('DROP PRIMARY KEY');
  for (const c of d.checks.drop) clauses.push(`DROP CONSTRAINT ${quoteIdent(c.name)}`);
  for (const c of d.droppedColumns) clauses.push(`DROP COLUMN ${quoteIdent(c.name)}`);

  // Walk the final column order over a simulation of the current one, so only columns that
  // actually move get a FIRST / AFTER clause.
  const cols = diff.after.columns;
  const changed = new Map(d.changedColumns.map((c) => [c.after.name, c]));
  const added = new Set(d.addedColumns.map((c) => c.name));
  const renamed = diff.renamedColumns ?? {};
  const dropped = new Set(d.droppedColumns.map((c) => c.name));
  const current = diff.before.columns
    .filter((c) => !dropped.has(c.name))
    .map((c) => renamed[c.name] ?? c.name);
  cols.forEach((col, i) => {
    const pos = i === 0 ? ' FIRST' : ` AFTER ${quoteIdent(cols[i - 1]!.name)}`;
    if (added.has(col.name)) {
      const atEnd = i >= current.length;
      current.splice(i, 0, col.name);
      clauses.push(`ADD COLUMN ${mysqlColumnSql(col)}${atEnd ? '' : pos}`);
      return;
    }
    const moves = current[i] !== col.name;
    if (moves) {
      current.splice(current.indexOf(col.name), 1);
      current.splice(i, 0, col.name);
    }
    const ch = changed.get(col.name);
    if (!ch && !moves) return;
    const position = moves ? pos : '';
    if (ch?.renamed)
      clauses.push(`CHANGE COLUMN ${quoteIdent(ch.before.name)} ${mysqlColumnSql(col)}${position}`);
    else clauses.push(`MODIFY COLUMN ${mysqlColumnSql(col)}${position}`);
  });

  if (d.primaryKey.add)
    clauses.push(`ADD PRIMARY KEY (${d.primaryKey.add.columns.map(quoteIdent).join(', ')})`);
  for (const i of d.indexes.add) clauses.push(`ADD ${indexClause(i)}`);
  for (const u of d.uniques.add) clauses.push(`ADD ${indexClause({ ...u, unique: true })}`);
  for (const c of d.checks.add)
    clauses.push(`ADD CONSTRAINT ${quoteIdent(c.name)} CHECK (${c.expression})`);
  for (const [k, v] of Object.entries(d.changedOptions)) {
    const render = TABLE_OPTIONS[k];
    if (render && v.after) clauses.push(render(v.after));
  }
  if (d.commentChanged) clauses.push(`COMMENT=${quoteLiteral(diff.after.comment ?? '')}`);
  if (clauses.length) out.push(`ALTER TABLE ${t}\n  ${clauses.join(',\n  ')}`);

  if (d.foreignKeys.add.length)
    out.push(
      `ALTER TABLE ${t}\n  ${d.foreignKeys.add.map((f) => `ADD ${fkClause(f)}`).join(',\n  ')}`,
    );
  for (const tr of d.triggers.add) out.push(mysqlCreateTrigger(table, tr));
  return out;
}
