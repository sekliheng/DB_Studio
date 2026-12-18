import { quoteLiteral, typeWithSize } from '../common/sql.js';
import { diffTables } from '../common/table-diff.js';
import type { ColumnDef, ForeignKeyDef, IndexDef, TableDiff } from '../types.js';
import { pgColumnSql, pgDdl, pgQualify, pgQuoteIdent } from './ddl.js';

const typeOf = (c: ColumnDef) =>
  `${typeWithSize(c)}${c.collation ? ` COLLATE ${pgQuoteIdent(c.collation)}` : ''}`;

function fkClause(schema: string | undefined, fk: ForeignKeyDef): string {
  let s = `ADD CONSTRAINT ${pgQuoteIdent(fk.name)} FOREIGN KEY (${fk.columns.map(pgQuoteIdent).join(', ')}) REFERENCES ${pgQualify({ schema: fk.refSchema ?? schema, name: fk.refTable })} (${fk.refColumns.map(pgQuoteIdent).join(', ')})`;
  if (fk.onUpdate && fk.onUpdate !== 'NO ACTION') s += ` ON UPDATE ${fk.onUpdate}`;
  if (fk.onDelete && fk.onDelete !== 'NO ACTION') s += ` ON DELETE ${fk.onDelete}`;
  return s;
}

const uniqueClause = (u: IndexDef) =>
  `ADD CONSTRAINT ${pgQuoteIdent(u.name)} UNIQUE (${u.columns.map((c) => pgQuoteIdent(c.name)).join(', ')})`;

/** Column-level changes: type, default, NOT NULL, identity, generated expression. */
function alterColumn(t: string, before: ColumnDef, after: ColumnDef): string[] {
  const col = pgQuoteIdent(after.name);
  const out: string[] = [];
  const a = (clause: string) => out.push(`ALTER TABLE ${t} ALTER COLUMN ${col} ${clause}`);
  if (typeOf(before) !== typeOf(after))
    a(`TYPE ${typeOf(after)} USING ${col}::${typeWithSize(after)}`);
  if (before.identity !== after.identity) {
    if (!after.identity) a('DROP IDENTITY');
    else if (!before.identity) {
      if (before.defaultValue != null) a('DROP DEFAULT');
      a(`ADD GENERATED ${after.identity === 'always' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY`);
    } else a(`SET GENERATED ${after.identity === 'always' ? 'ALWAYS' : 'BY DEFAULT'}`);
  }
  if (!after.identity && (before.defaultValue ?? null) !== (after.defaultValue ?? null))
    a(after.defaultValue != null ? `SET DEFAULT ${after.defaultValue}` : 'DROP DEFAULT');
  if (before.nullable !== after.nullable) a(after.nullable ? 'DROP NOT NULL' : 'SET NOT NULL');
  if (before.generated && !after.generated) a('DROP EXPRESSION');
  return out;
}

/**
 * ALTER statements for PostgreSQL, one change per statement (DDL is transactional, so the
 * server runs them in one transaction). Columns cannot be reordered in PostgreSQL.
 */
export function pgAlterTable(diff: TableDiff): string[] {
  const d = diffTables(diff);
  const schema = diff.after.schema ?? diff.before.schema;
  const table = { schema, name: diff.after.name };
  const t = pgQualify(table);
  const out: string[] = [];
  if (d.renamedTable)
    out.push(
      `ALTER TABLE ${pgQualify({ schema, name: d.renamedTable.from })} RENAME TO ${pgQuoteIdent(d.renamedTable.to)}`,
    );
  for (const c of d.changedColumns)
    if (c.renamed)
      out.push(
        `ALTER TABLE ${t} RENAME COLUMN ${pgQuoteIdent(c.before.name)} TO ${pgQuoteIdent(c.after.name)}`,
      );

  for (const f of d.foreignKeys.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${pgQuoteIdent(f.name)}`);
  for (const u of d.uniques.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${pgQuoteIdent(u.name)}`);
  for (const c of d.checks.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${pgQuoteIdent(c.name)}`);
  if (d.primaryKey.drop) {
    const name = diff.before.primaryKey?.name ?? `${diff.before.name}_pkey`;
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${pgQuoteIdent(name)}`);
  }
  for (const i of d.indexes.drop) out.push(`DROP INDEX ${pgQualify({ schema, name: i.name })}`);
  for (const tr of d.triggers.drop) out.push(`DROP TRIGGER ${pgQuoteIdent(tr.name)} ON ${t}`);
  for (const c of d.droppedColumns)
    out.push(`ALTER TABLE ${t} DROP COLUMN ${pgQuoteIdent(c.name)}`);

  for (const c of d.addedColumns) out.push(`ALTER TABLE ${t} ADD COLUMN ${pgColumnSql(c)}`);
  for (const c of d.changedColumns) {
    // A new or changed generation expression needs the column re-created (values are computed,
    // so nothing is lost). SET EXPRESSION only exists from PostgreSQL 17.
    if (
      c.after.generated &&
      JSON.stringify(c.before.generated) !== JSON.stringify(c.after.generated)
    ) {
      out.push(`ALTER TABLE ${t} DROP COLUMN ${pgQuoteIdent(c.after.name)}`);
      out.push(`ALTER TABLE ${t} ADD COLUMN ${pgColumnSql(c.after)}`);
    } else out.push(...alterColumn(t, c.before, c.after));
  }

  const comment = (c: ColumnDef) =>
    `COMMENT ON COLUMN ${t}.${pgQuoteIdent(c.name)} IS ${c.comment ? quoteLiteral(c.comment) : 'NULL'}`;
  for (const c of d.addedColumns) if (c.comment) out.push(comment(c));
  for (const c of d.changedColumns)
    if ((c.before.comment ?? '') !== (c.after.comment ?? '')) out.push(comment(c.after));
  if (d.commentChanged)
    out.push(
      `COMMENT ON TABLE ${t} IS ${diff.after.comment ? quoteLiteral(diff.after.comment) : 'NULL'}`,
    );

  if (d.primaryKey.add) {
    const name = d.primaryKey.add.name ? `CONSTRAINT ${pgQuoteIdent(d.primaryKey.add.name)} ` : '';
    out.push(
      `ALTER TABLE ${t} ADD ${name}PRIMARY KEY (${d.primaryKey.add.columns.map(pgQuoteIdent).join(', ')})`,
    );
  }
  for (const u of d.uniques.add) out.push(`ALTER TABLE ${t} ${uniqueClause(u)}`);
  for (const c of d.checks.add)
    out.push(`ALTER TABLE ${t} ADD CONSTRAINT ${pgQuoteIdent(c.name)} CHECK (${c.expression})`);
  for (const i of d.indexes.add) out.push(...pgDdl.buildCreateIndex(table, i));
  for (const f of d.foreignKeys.add) out.push(`ALTER TABLE ${t} ${fkClause(schema, f)}`);
  // PostgreSQL trigger definitions are complete CREATE TRIGGER statements.
  for (const tr of d.triggers.add) out.push(tr.body);

  const opt = d.changedOptions;
  if (opt.unlogged)
    out.push(`ALTER TABLE ${t} SET ${opt.unlogged.after === 'true' ? 'UNLOGGED' : 'LOGGED'}`);
  if (opt.tablespace?.after)
    out.push(`ALTER TABLE ${t} SET TABLESPACE ${pgQuoteIdent(opt.tablespace.after)}`);
  return out;
}
