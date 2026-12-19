import { NotSupportedError } from '../common/errors.js';
import { quoteLiteral } from '../common/sql.js';
import { diffTables } from '../common/table-diff.js';
import type {
  ColumnDef,
  ForeignKeyDef,
  IndexDef,
  ObjectPath,
  ObjectRef,
  TableDdlGenerator,
  TableDiff,
  TableStructure,
} from '../types.js';

export const oracleQuoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** "SCHEMA"."NAME" (Oracle has one database per connection; schemas are users). */
export function oracleQualify(ref: { schema?: string; name: string }): string {
  return ref.schema
    ? `${oracleQuoteIdent(ref.schema)}.${oracleQuoteIdent(ref.name)}`
    : oracleQuoteIdent(ref.name);
}

export function oracleType(
  c: Pick<ColumnDef, 'dataType' | 'length' | 'precision' | 'scale'>,
): string {
  const t = c.dataType.toUpperCase();
  const ts = /^TIMESTAMP(.*)$/.exec(t);
  if (ts) return `TIMESTAMP${c.precision != null ? `(${c.precision})` : ''}${ts[1]}`;
  if (c.length != null) return `${t}(${c.length})`;
  if (c.precision != null && c.scale != null) return `${t}(${c.precision}, ${c.scale})`;
  if (c.precision != null) return `${t}(${c.precision})`;
  return t;
}

const identity = (c: ColumnDef) =>
  `GENERATED ${c.identity === 'always' ? 'ALWAYS' : 'BY DEFAULT ON NULL'} AS IDENTITY`;

export function oracleColumnSql(c: ColumnDef): string {
  const parts = [oracleQuoteIdent(c.name), oracleType(c)];
  if (c.generated) parts.push(`GENERATED ALWAYS AS (${c.generated.expression}) VIRTUAL`);
  else if (c.autoIncrement || c.identity) parts.push(identity(c));
  else if (c.defaultValue != null && c.defaultValue !== '') parts.push(`DEFAULT ${c.defaultValue}`);
  if (!c.nullable && !c.generated) parts.push('NOT NULL');
  return parts.join(' ');
}

const cols = (names: string[]) => names.map(oracleQuoteIdent).join(', ');

function fkSql(schema: string | undefined, fk: ForeignKeyDef): string {
  let s = `CONSTRAINT ${oracleQuoteIdent(fk.name)} FOREIGN KEY (${cols(fk.columns)}) REFERENCES ${oracleQualify({ schema: fk.refSchema ?? schema, name: fk.refTable })} (${cols(fk.refColumns)})`;
  // Oracle supports ON DELETE CASCADE / SET NULL only; there is no ON UPDATE.
  if (fk.onDelete === 'CASCADE' || fk.onDelete === 'SET NULL') s += ` ON DELETE ${fk.onDelete}`;
  return s;
}

function createIndex(table: ObjectPath & { name: string }, i: IndexDef): string {
  const list = i.columns
    .map((c) => `${c.expression ?? oracleQuoteIdent(c.name)}${c.order === 'desc' ? ' DESC' : ''}`)
    .join(', ');
  const kind = i.unique ? 'UNIQUE ' : i.method?.toUpperCase() === 'BITMAP' ? 'BITMAP ' : '';
  return `CREATE ${kind}INDEX ${oracleQualify({ schema: table.schema, name: i.name })} ON ${oracleQualify(table)} (${list})`;
}

const comment = (target: string, text: string | undefined) =>
  `COMMENT ON ${target} IS ${quoteLiteral(text ?? '')}`;

function buildCreateTable(t: TableStructure): string[] {
  const lines = t.columns.map((c) => `  ${oracleColumnSql(c)}`);
  if (t.primaryKey?.columns.length)
    lines.push(
      `  ${t.primaryKey.name ? `CONSTRAINT ${oracleQuoteIdent(t.primaryKey.name)} ` : ''}PRIMARY KEY (${cols(t.primaryKey.columns)})`,
    );
  for (const u of t.uniques)
    lines.push(
      `  CONSTRAINT ${oracleQuoteIdent(u.name)} UNIQUE (${cols(u.columns.map((c) => c.name))})`,
    );
  for (const c of t.checks)
    lines.push(`  CONSTRAINT ${oracleQuoteIdent(c.name)} CHECK (${c.expression})`);
  for (const fk of t.foreignKeys) lines.push(`  ${fkSql(t.schema, fk)}`);
  const tbl = oracleQualify(t);
  return [
    `CREATE TABLE ${tbl} (\n${lines.join(',\n')}\n)`,
    ...t.indexes.map((i) => createIndex(t, i)),
    ...(t.comment ? [comment(`TABLE ${tbl}`, t.comment)] : []),
    ...t.columns
      .filter((c) => c.comment)
      .map((c) => comment(`COLUMN ${tbl}.${oracleQuoteIdent(c.name)}`, c.comment)),
    ...t.triggers.filter((tr) => /^\s*CREATE\s/i.test(tr.body)).map((tr) => tr.body),
  ];
}

/**
 * Oracle DDL commits each statement, so a failing step leaves earlier steps applied; the order
 * drops dependents first and adds them last, like the other engines.
 */
function buildAlterTable(diff: TableDiff): string[] {
  const d = diffTables(diff);
  const schema = diff.after.schema ?? diff.before.schema;
  const table = { schema, name: diff.after.name };
  const out: string[] = [];
  if (d.renamedTable)
    out.push(
      `ALTER TABLE ${oracleQualify({ schema, name: d.renamedTable.from })} RENAME TO ${oracleQuoteIdent(d.renamedTable.to)}`,
    );
  const t = oracleQualify(table);
  for (const c of d.changedColumns)
    if (c.renamed)
      out.push(
        `ALTER TABLE ${t} RENAME COLUMN ${oracleQuoteIdent(c.before.name)} TO ${oracleQuoteIdent(c.after.name)}`,
      );

  for (const f of d.foreignKeys.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${oracleQuoteIdent(f.name)}`);
  for (const u of d.uniques.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${oracleQuoteIdent(u.name)}`);
  for (const c of d.checks.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${oracleQuoteIdent(c.name)}`);
  if (d.primaryKey.drop) out.push(`ALTER TABLE ${t} DROP PRIMARY KEY`);
  for (const i of d.indexes.drop) out.push(`DROP INDEX ${oracleQualify({ schema, name: i.name })}`);
  for (const c of d.droppedColumns)
    out.push(`ALTER TABLE ${t} DROP COLUMN ${oracleQuoteIdent(c.name)}`);

  for (const c of d.addedColumns) out.push(`ALTER TABLE ${t} ADD (${oracleColumnSql(c)})`);
  for (const { before: b, after: a } of d.changedColumns) {
    const col = oracleQuoteIdent(a.name);
    if (a.generated || b.generated) {
      if (
        JSON.stringify(a.generated) !== JSON.stringify(b.generated) ||
        oracleType(a) !== oracleType(b)
      )
        out.push(
          `ALTER TABLE ${t} DROP COLUMN ${col}`,
          `ALTER TABLE ${t} ADD (${oracleColumnSql(a)})`,
        );
      continue;
    }
    const parts: string[] = [];
    if (oracleType(a) !== oracleType(b)) parts.push(oracleType(a));
    const idA = Boolean(a.autoIncrement || a.identity);
    const idB = Boolean(b.autoIncrement || b.identity);
    if (idA && (!idB || a.identity !== b.identity)) parts.push(identity(a));
    if (!idA && (b.defaultValue ?? null) !== (a.defaultValue ?? null))
      parts.push(
        `DEFAULT ${a.defaultValue != null && a.defaultValue !== '' ? a.defaultValue : 'NULL'}`,
      );
    // Repeating the current NULL / NOT NULL is an error (ORA-01442), so only changes are sent.
    if (a.nullable !== b.nullable) parts.push(a.nullable ? 'NULL' : 'NOT NULL');
    if (idB && !idA) out.push(`ALTER TABLE ${t} MODIFY (${col} DROP IDENTITY)`);
    if (parts.length) out.push(`ALTER TABLE ${t} MODIFY (${col} ${parts.join(' ')})`);
  }

  if (d.primaryKey.add) {
    const name = d.primaryKey.add.name
      ? `CONSTRAINT ${oracleQuoteIdent(d.primaryKey.add.name)} `
      : '';
    out.push(`ALTER TABLE ${t} ADD ${name}PRIMARY KEY (${cols(d.primaryKey.add.columns)})`);
  }
  for (const u of d.uniques.add)
    out.push(
      `ALTER TABLE ${t} ADD CONSTRAINT ${oracleQuoteIdent(u.name)} UNIQUE (${cols(u.columns.map((c) => c.name))})`,
    );
  for (const c of d.checks.add)
    out.push(`ALTER TABLE ${t} ADD CONSTRAINT ${oracleQuoteIdent(c.name)} CHECK (${c.expression})`);
  for (const i of d.indexes.add) out.push(createIndex(table, i));
  for (const f of d.foreignKeys.add) out.push(`ALTER TABLE ${t} ADD ${fkSql(schema, f)}`);

  if (d.commentChanged) out.push(comment(`TABLE ${t}`, diff.after.comment));
  for (const c of d.addedColumns)
    if (c.comment) out.push(comment(`COLUMN ${t}.${oracleQuoteIdent(c.name)}`, c.comment));
  for (const c of d.changedColumns)
    if ((c.before.comment ?? '') !== (c.after.comment ?? ''))
      out.push(comment(`COLUMN ${t}.${oracleQuoteIdent(c.after.name)}`, c.after.comment));
  return out;
}

const DROP_KIND: Partial<Record<ObjectRef['type'], string>> = {
  table: 'TABLE',
  view: 'VIEW',
  materializedView: 'MATERIALIZED VIEW',
  function: 'FUNCTION',
  procedure: 'PROCEDURE',
  package: 'PACKAGE',
  trigger: 'TRIGGER',
  sequence: 'SEQUENCE',
  synonym: 'SYNONYM',
  index: 'INDEX',
};

export const oracleDdl: TableDdlGenerator = {
  quoteIdent: oracleQuoteIdent,
  qualify: oracleQualify,
  buildCreateTable,
  buildAlterTable,

  buildDrop(ref: ObjectRef, opts: { cascade?: boolean; ifExists?: boolean } = {}): string[] {
    const exists = opts.ifExists ? 'IF EXISTS ' : '';
    if (ref.type === 'user')
      return [`DROP USER ${exists}${oracleQuoteIdent(ref.name)}${opts.cascade ? ' CASCADE' : ''}`];
    if (ref.type === 'role') return [`DROP ROLE ${exists}${oracleQuoteIdent(ref.name)}`];
    const kind = DROP_KIND[ref.type];
    if (!kind) throw new NotSupportedError(`Dropping a ${ref.type}`, 'Oracle');
    // IF EXISTS needs Oracle 23ai.
    const cascade = ref.type === 'table' && opts.cascade ? ' CASCADE CONSTRAINTS' : '';
    return [`DROP ${kind} ${exists}${oracleQualify(ref)}${cascade}`];
  },

  buildCreateIndex: (table, index) => [createIndex(table, index)],

  buildRename(ref: ObjectRef, newName: string): string[] {
    if (ref.type === 'table')
      return [`ALTER TABLE ${oracleQualify(ref)} RENAME TO ${oracleQuoteIdent(newName)}`];
    if (ref.type === 'index')
      return [`ALTER INDEX ${oracleQualify(ref)} RENAME TO ${oracleQuoteIdent(newName)}`];
    if (ref.type === 'view' || ref.type === 'sequence' || ref.type === 'synonym')
      return [`RENAME ${oracleQuoteIdent(ref.name)} TO ${oracleQuoteIdent(newName)}`];
    throw new NotSupportedError(`Renaming a ${ref.type}`, 'Oracle');
  },

  buildTruncate: (ref: ObjectRef) => [`TRUNCATE TABLE ${oracleQualify(ref)}`],
};
