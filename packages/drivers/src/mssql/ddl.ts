import { NotSupportedError } from '../common/errors.js';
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

export const mssqlQuoteIdent = (name: string) => `[${name.replace(/]/g, ']]')}]`;
/** N'…' Unicode literal. */
export const nstr = (v: string) => `N'${v.replace(/'/g, "''")}'`;

/** [schema].[name]. The session's database is chosen with USE, so it is not part of the name. */
export function mssqlQualify(ref: { schema?: string; name: string }): string {
  return `${mssqlQuoteIdent(ref.schema || 'dbo')}.${mssqlQuoteIdent(ref.name)}`;
}

const MAX_TYPES = new Set(['varchar', 'nvarchar', 'varbinary']);
const NO_SIZE = new Set([
  'int',
  'bigint',
  'smallint',
  'tinyint',
  'bit',
  'money',
  'smallmoney',
  'date',
  'datetime',
  'smalldatetime',
  'text',
  'ntext',
  'image',
  'xml',
  'uniqueidentifier',
  'real',
  'sql_variant',
  'timestamp',
  'rowversion',
  'hierarchyid',
  'geography',
  'geometry',
]);

export function mssqlType(
  c: Pick<ColumnDef, 'dataType' | 'length' | 'precision' | 'scale'>,
): string {
  const t = c.dataType.toLowerCase();
  if (NO_SIZE.has(t)) return t.toUpperCase();
  if (c.length === -1 && MAX_TYPES.has(t)) return `${t.toUpperCase()}(MAX)`;
  if (c.length != null) return `${t.toUpperCase()}(${c.length})`;
  if (c.precision != null && c.scale != null)
    return `${t.toUpperCase()}(${c.precision}, ${c.scale})`;
  if (c.precision != null) return `${t.toUpperCase()}(${c.precision})`;
  return t.toUpperCase();
}

/** Column definition; defaults get a named constraint so later edits can drop them. */
export function mssqlColumnSql(c: ColumnDef, table?: string): string {
  const name = mssqlQuoteIdent(c.name);
  if (c.generated)
    return `${name} AS (${c.generated.expression})${c.generated.stored ? ' PERSISTED' : ''}`;
  const parts = [name, mssqlType(c)];
  if (c.collation) parts.push(`COLLATE ${c.collation}`);
  if (c.autoIncrement) parts.push('IDENTITY(1, 1)');
  parts.push(c.nullable ? 'NULL' : 'NOT NULL');
  if (c.defaultValue != null && c.defaultValue !== '' && !c.autoIncrement)
    parts.push(
      `${table ? `CONSTRAINT ${mssqlQuoteIdent(`DF_${table}_${c.name}`)} ` : ''}DEFAULT ${c.defaultValue}`,
    );
  return parts.join(' ');
}

const cols = (names: string[]) => names.map(mssqlQuoteIdent).join(', ');

export function fkSql(schema: string | undefined, fk: ForeignKeyDef): string {
  let s = `CONSTRAINT ${mssqlQuoteIdent(fk.name)} FOREIGN KEY (${cols(fk.columns)}) REFERENCES ${mssqlQualify({ schema: fk.refSchema ?? schema, name: fk.refTable })} (${cols(fk.refColumns)})`;
  if (fk.onDelete && fk.onDelete !== 'NO ACTION' && fk.onDelete !== 'RESTRICT')
    s += ` ON DELETE ${fk.onDelete}`;
  if (fk.onUpdate && fk.onUpdate !== 'NO ACTION' && fk.onUpdate !== 'RESTRICT')
    s += ` ON UPDATE ${fk.onUpdate}`;
  return s;
}

function createIndex(table: ObjectPath & { name: string }, i: IndexDef): string {
  const list = i.columns
    .map((c) => `${c.expression ?? mssqlQuoteIdent(c.name)}${c.order === 'desc' ? ' DESC' : ''}`)
    .join(', ');
  const kind = i.method?.toUpperCase() === 'CLUSTERED' ? 'CLUSTERED ' : '';
  return `CREATE ${i.unique ? 'UNIQUE ' : ''}${kind}INDEX ${mssqlQuoteIdent(i.name)} ON ${mssqlQualify(table)} (${list})${i.where ? ` WHERE ${i.where}` : ''}`;
}

/** sp_addextendedproperty / update / drop for MS_Description comments. */
export function commentSql(
  schema: string,
  table: string,
  column: string | undefined,
  before: string | undefined,
  after: string | undefined,
): string[] {
  if ((before ?? '') === (after ?? '')) return [];
  const target = `N'SCHEMA', ${nstr(schema)}, N'TABLE', ${nstr(table)}${column ? `, N'COLUMN', ${nstr(column)}` : ''}`;
  if (!after) return [`EXEC sp_dropextendedproperty N'MS_Description', ${target}`];
  const proc = before ? 'sp_updateextendedproperty' : 'sp_addextendedproperty';
  return [`EXEC ${proc} N'MS_Description', ${nstr(after)}, ${target}`];
}

function buildCreateTable(t: TableStructure): string[] {
  const schema = t.schema || 'dbo';
  const lines = t.columns.map((c) => `  ${mssqlColumnSql(c, t.name)}`);
  if (t.primaryKey?.columns.length) {
    const name = t.primaryKey.name ? `CONSTRAINT ${mssqlQuoteIdent(t.primaryKey.name)} ` : '';
    const kind = t.options.primaryKeyClustered === 'false' ? ' NONCLUSTERED' : '';
    lines.push(`  ${name}PRIMARY KEY${kind} (${cols(t.primaryKey.columns)})`);
  }
  for (const u of t.uniques)
    lines.push(
      `  CONSTRAINT ${mssqlQuoteIdent(u.name)} UNIQUE (${cols(u.columns.map((c) => c.name))})`,
    );
  for (const c of t.checks)
    lines.push(`  CONSTRAINT ${mssqlQuoteIdent(c.name)} CHECK (${c.expression})`);
  for (const fk of t.foreignKeys) lines.push(`  ${fkSql(schema, fk)}`);
  return [
    `CREATE TABLE ${mssqlQualify(t)} (\n${lines.join(',\n')}\n)`,
    ...t.indexes.map((i) => createIndex(t, i)),
    ...commentSql(schema, t.name, undefined, undefined, t.comment),
    ...t.columns.flatMap((c) => commentSql(schema, t.name, c.name, undefined, c.comment)),
    // Triggers read from the database are complete CREATE TRIGGER statements.
    ...t.triggers.map((tr) => tr.body),
  ];
}

/** Drop a column's default constraint, whatever SQL Server named it. */
function dropDefault(t: string, column: string): string {
  return `DECLARE @df sysname = (SELECT name FROM sys.default_constraints WHERE parent_object_id = OBJECT_ID(${nstr(t)}) AND parent_column_id = COLUMNPROPERTY(OBJECT_ID(${nstr(t)}), ${nstr(column)}, 'ColumnId'));
IF @df IS NOT NULL EXEC(N'ALTER TABLE ${t.replace(/'/g, "''")} DROP CONSTRAINT [' + @df + N']')`;
}

function buildAlterTable(diff: TableDiff): string[] {
  const d = diffTables(diff);
  const schema = diff.after.schema || diff.before.schema || 'dbo';
  const table = { schema, name: diff.after.name };
  const out: string[] = [];
  if (d.renamedTable)
    out.push(
      `EXEC sp_rename ${nstr(mssqlQualify({ schema, name: d.renamedTable.from }))}, ${nstr(d.renamedTable.to)}`,
    );
  const t = mssqlQualify(table);
  for (const c of d.changedColumns)
    if (c.renamed)
      out.push(
        `EXEC sp_rename ${nstr(`${t}.${mssqlQuoteIdent(c.before.name)}`)}, ${nstr(c.after.name)}, N'COLUMN'`,
      );

  for (const tr of d.triggers.drop)
    out.push(`DROP TRIGGER ${mssqlQualify({ schema, name: tr.name })}`);
  for (const f of d.foreignKeys.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${mssqlQuoteIdent(f.name)}`);
  for (const u of d.uniques.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${mssqlQuoteIdent(u.name)}`);
  for (const c of d.checks.drop)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${mssqlQuoteIdent(c.name)}`);
  for (const i of d.indexes.drop) out.push(`DROP INDEX ${mssqlQuoteIdent(i.name)} ON ${t}`);
  if (d.primaryKey.drop && diff.before.primaryKey?.name)
    out.push(`ALTER TABLE ${t} DROP CONSTRAINT ${mssqlQuoteIdent(diff.before.primaryKey.name)}`);
  for (const c of d.droppedColumns) {
    if (c.defaultValue != null) out.push(dropDefault(t, c.name));
    out.push(`ALTER TABLE ${t} DROP COLUMN ${mssqlQuoteIdent(c.name)}`);
  }

  for (const c of d.addedColumns) out.push(`ALTER TABLE ${t} ADD ${mssqlColumnSql(c, table.name)}`);
  for (const { before: b, after: a } of d.changedColumns) {
    const col = mssqlQuoteIdent(a.name);
    if (a.generated || b.generated) {
      if (
        JSON.stringify(a.generated) !== JSON.stringify(b.generated) ||
        mssqlType(a) !== mssqlType(b)
      ) {
        out.push(
          `ALTER TABLE ${t} DROP COLUMN ${col}`,
          `ALTER TABLE ${t} ADD ${mssqlColumnSql(a, table.name)}`,
        );
      }
      continue;
    }
    if (Boolean(a.autoIncrement) !== Boolean(b.autoIncrement))
      throw new NotSupportedError(
        'Adding or removing IDENTITY on an existing column',
        'SQL Server',
      );
    const defChanged = (b.defaultValue ?? null) !== (a.defaultValue ?? null);
    if (defChanged && b.defaultValue != null) out.push(dropDefault(t, a.name));
    if (
      mssqlType(a) !== mssqlType(b) ||
      a.nullable !== b.nullable ||
      (a.collation ?? '') !== (b.collation ?? '')
    )
      out.push(
        `ALTER TABLE ${t} ALTER COLUMN ${col} ${mssqlType(a)}${a.collation ? ` COLLATE ${a.collation}` : ''} ${a.nullable ? 'NULL' : 'NOT NULL'}`,
      );
    if (defChanged && a.defaultValue != null && a.defaultValue !== '')
      out.push(
        `ALTER TABLE ${t} ADD CONSTRAINT ${mssqlQuoteIdent(`DF_${table.name}_${a.name}`)} DEFAULT ${a.defaultValue} FOR ${col}`,
      );
  }

  if (d.primaryKey.add) {
    const name = d.primaryKey.add.name
      ? `CONSTRAINT ${mssqlQuoteIdent(d.primaryKey.add.name)} `
      : '';
    out.push(`ALTER TABLE ${t} ADD ${name}PRIMARY KEY (${cols(d.primaryKey.add.columns)})`);
  }
  for (const u of d.uniques.add)
    out.push(
      `ALTER TABLE ${t} ADD CONSTRAINT ${mssqlQuoteIdent(u.name)} UNIQUE (${cols(u.columns.map((c) => c.name))})`,
    );
  for (const c of d.checks.add)
    out.push(`ALTER TABLE ${t} ADD CONSTRAINT ${mssqlQuoteIdent(c.name)} CHECK (${c.expression})`);
  for (const i of d.indexes.add) out.push(createIndex(table, i));
  for (const f of d.foreignKeys.add) out.push(`ALTER TABLE ${t} ADD ${fkSql(schema, f)}`);

  out.push(...commentSql(schema, table.name, undefined, diff.before.comment, diff.after.comment));
  for (const c of d.addedColumns)
    out.push(...commentSql(schema, table.name, c.name, undefined, c.comment));
  for (const c of d.changedColumns)
    out.push(...commentSql(schema, table.name, c.after.name, c.before.comment, c.after.comment));
  for (const tr of d.triggers.add) out.push(tr.body);
  return out;
}

const DROP_KIND: Partial<Record<ObjectRef['type'], string>> = {
  table: 'TABLE',
  view: 'VIEW',
  function: 'FUNCTION',
  procedure: 'PROCEDURE',
  trigger: 'TRIGGER',
  sequence: 'SEQUENCE',
  synonym: 'SYNONYM',
};

export const mssqlDdl: TableDdlGenerator = {
  quoteIdent: mssqlQuoteIdent,
  qualify: mssqlQualify,
  buildCreateTable,
  buildAlterTable,

  buildDrop(ref: ObjectRef, opts: { ifExists?: boolean } = {}): string[] {
    if (ref.type === 'index') {
      if (!ref.parent)
        throw new NotSupportedError('Dropping an index without its table', 'SQL Server');
      return [
        `DROP INDEX ${opts.ifExists ? 'IF EXISTS ' : ''}${mssqlQuoteIdent(ref.name)} ON ${mssqlQualify({ schema: ref.schema, name: ref.parent })}`,
      ];
    }
    if (ref.type === 'user')
      return [
        `${opts.ifExists ? `IF SUSER_ID(${nstr(ref.name)}) IS NOT NULL ` : ''}DROP LOGIN ${mssqlQuoteIdent(ref.name)}`,
      ];
    const kind = DROP_KIND[ref.type];
    if (!kind) throw new NotSupportedError(`Dropping a ${ref.type}`, 'SQL Server');
    return [`DROP ${kind} ${opts.ifExists ? 'IF EXISTS ' : ''}${mssqlQualify(ref)}`];
  },

  buildCreateIndex: (table, index) => [createIndex(table, index)],

  buildRename(ref: ObjectRef, newName: string): string[] {
    if (ref.type === 'index' && ref.parent)
      return [
        `EXEC sp_rename ${nstr(`${mssqlQualify({ schema: ref.schema, name: ref.parent })}.${mssqlQuoteIdent(ref.name)}`)}, ${nstr(newName)}, N'INDEX'`,
      ];
    if (!['table', 'view', 'function', 'procedure', 'sequence', 'synonym'].includes(ref.type))
      throw new NotSupportedError(`Renaming a ${ref.type}`, 'SQL Server');
    return [`EXEC sp_rename ${nstr(mssqlQualify(ref))}, ${nstr(newName)}`];
  },

  buildTruncate: (ref: ObjectRef) => [`TRUNCATE TABLE ${mssqlQualify(ref)}`],
};
