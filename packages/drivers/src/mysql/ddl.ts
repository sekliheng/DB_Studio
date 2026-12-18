import { mysqlAlterTable } from './alter.js';
import { NotSupportedError } from '../common/errors.js';
import { quoteLiteral, typeWithSize } from '../common/sql.js';
import type {
  ColumnDef,
  TableDdlGenerator,
  IndexDef,
  ObjectPath,
  ObjectRef,
  TableDiff,
  TableStructure,
} from '../types.js';

export const quoteIdent = (name: string) => `\`${name.replace(/`/g, '``')}\``;
export const qualify = (ref: { database?: string; schema?: string; name: string }) => {
  const db = ref.database ?? ref.schema;
  return db ? `${quoteIdent(db)}.${quoteIdent(ref.name)}` : quoteIdent(ref.name);
};

export function mysqlColumnSql(c: ColumnDef): string {
  let type: string;
  if ((c.dataType === 'enum' || c.dataType === 'set') && c.enumValues) {
    type = `${c.dataType}(${c.enumValues.map(quoteLiteral).join(',')})`;
  } else {
    type = typeWithSize(c);
  }
  const parts = [quoteIdent(c.name), type];
  if (c.unsigned) parts.push('UNSIGNED');
  if (c.zerofill) parts.push('ZEROFILL');
  if (c.charset) parts.push(`CHARACTER SET ${c.charset}`);
  if (c.collation) parts.push(`COLLATE ${c.collation}`);
  if (c.generated) {
    parts.push(
      `GENERATED ALWAYS AS (${c.generated.expression}) ${c.generated.stored ? 'STORED' : 'VIRTUAL'}`,
    );
  }
  parts.push(c.nullable ? 'NULL' : 'NOT NULL');
  if (!c.generated && c.defaultValue !== undefined) {
    if (c.defaultValue !== null) parts.push(`DEFAULT ${c.defaultValue}`);
    else if (c.nullable) parts.push('DEFAULT NULL');
  }
  if (c.onUpdate) parts.push(`ON UPDATE ${c.onUpdate}`);
  if (c.autoIncrement) parts.push('AUTO_INCREMENT');
  if (c.comment) parts.push(`COMMENT ${quoteLiteral(c.comment)}`);
  return parts.join(' ');
}

function indexColumns(idx: IndexDef): string {
  return idx.columns
    .map((c) => {
      const base = c.expression
        ? `(${c.expression})`
        : `${quoteIdent(c.name)}${c.length ? `(${c.length})` : ''}`;
      return c.order === 'desc' ? `${base} DESC` : base;
    })
    .join(', ');
}

function indexParts(idx: IndexDef) {
  const kind = idx.unique
    ? 'UNIQUE INDEX'
    : /FULLTEXT|SPATIAL/i.test(idx.method ?? '')
      ? `${idx.method!.toUpperCase()} INDEX`
      : 'INDEX';
  const using =
    idx.method && /BTREE|HASH/i.test(idx.method) ? ` USING ${idx.method.toUpperCase()}` : '';
  const comment = idx.comment ? ` COMMENT ${quoteLiteral(idx.comment)}` : '';
  return { kind, cols: indexColumns(idx), suffix: `${using}${comment}` };
}

export function indexClause(idx: IndexDef): string {
  const p = indexParts(idx);
  return `${p.kind} ${quoteIdent(idx.name)} (${p.cols})${p.suffix}`;
}

export const mysqlDdl: TableDdlGenerator = {
  quoteIdent,
  qualify,

  buildCreateTable(t: TableStructure): string[] {
    const lines = t.columns.map((c) => `  ${mysqlColumnSql(c)}`);
    if (t.primaryKey?.columns.length)
      lines.push(`  PRIMARY KEY (${t.primaryKey.columns.map(quoteIdent).join(', ')})`);
    for (const i of t.indexes) lines.push(`  ${indexClause(i)}`);
    for (const u of t.uniques) lines.push(`  ${indexClause({ ...u, unique: true })}`);
    for (const fk of t.foreignKeys) {
      let s = `  CONSTRAINT ${quoteIdent(fk.name)} FOREIGN KEY (${fk.columns.map(quoteIdent).join(', ')}) REFERENCES ${qualify({ database: fk.refSchema, name: fk.refTable })} (${fk.refColumns.map(quoteIdent).join(', ')})`;
      if (fk.onDelete && fk.onDelete !== 'NO ACTION') s += ` ON DELETE ${fk.onDelete}`;
      if (fk.onUpdate && fk.onUpdate !== 'NO ACTION') s += ` ON UPDATE ${fk.onUpdate}`;
      lines.push(s);
    }
    for (const c of t.checks)
      lines.push(`  CONSTRAINT ${quoteIdent(c.name)} CHECK (${c.expression})`);
    const opts: string[] = [];
    if (t.options.engine) opts.push(`ENGINE=${t.options.engine}`);
    if (t.options.charset) opts.push(`DEFAULT CHARSET=${t.options.charset}`);
    if (t.options.collation) opts.push(`COLLATE=${t.options.collation}`);
    if (t.options.rowFormat) opts.push(`ROW_FORMAT=${t.options.rowFormat.toUpperCase()}`);
    if (t.comment) opts.push(`COMMENT=${quoteLiteral(t.comment)}`);
    return [
      `CREATE TABLE ${qualify(t)} (\n${lines.join(',\n')}\n)${opts.length ? ' ' + opts.join(' ') : ''}`,
    ];
  },

  buildAlterTable(diff: TableDiff): string[] {
    return mysqlAlterTable(diff);
  },

  buildDrop(ref: ObjectRef, opts = {}): string[] {
    const ifExists = opts.ifExists ? ' IF EXISTS' : '';
    switch (ref.type) {
      case 'index':
        return [
          `DROP INDEX ${quoteIdent(ref.name)} ON ${qualify({ database: ref.database, name: ref.parent ?? '' })}`,
        ];
      case 'trigger':
        return [`DROP TRIGGER${ifExists} ${qualify(ref)}`];
      case 'user': {
        const [u, h = '%'] = ref.name.split('@');
        return [`DROP USER${ifExists} ${quoteLiteral(u!)}@${quoteLiteral(h)}`];
      }
      case 'table':
      case 'view':
      case 'function':
      case 'procedure':
      case 'event':
      case 'sequence':
        return [`DROP ${ref.type.toUpperCase()}${ifExists} ${qualify(ref)}`];
      default:
        throw new NotSupportedError(`DROP ${ref.type}`, 'mysql');
    }
  },

  buildCreateIndex(table: ObjectPath & { name: string }, idx: IndexDef): string[] {
    const p = indexParts(idx);
    return [`CREATE ${p.kind} ${quoteIdent(idx.name)} ON ${qualify(table)} (${p.cols})${p.suffix}`];
  },

  buildRename(ref: ObjectRef, newName: string): string[] {
    if (ref.type === 'table' || ref.type === 'view') {
      return [
        `RENAME TABLE ${qualify(ref)} TO ${qualify({ database: ref.database, name: newName })}`,
      ];
    }
    if (ref.type === 'event')
      return [
        `ALTER EVENT ${qualify(ref)} RENAME TO ${qualify({ database: ref.database, name: newName })}`,
      ];
    throw new NotSupportedError(`Renaming ${ref.type}`, 'mysql');
  },

  buildTruncate(ref: ObjectRef): string[] {
    return [`TRUNCATE TABLE ${qualify(ref)}`];
  },
};
