import type { ColumnDef, Engine } from '@dbstudio/shared';

/**
 * Engine-neutral column types, used to copy tables between engines (Data Transfer) and to create
 * tables for imported files. Each engine maps its native names to one of these and back.
 */
export type GenericKind =
  | 'bool'
  | 'int8'
  | 'int16'
  | 'int32'
  | 'int64'
  | 'decimal'
  | 'float32'
  | 'float64'
  | 'char'
  | 'varchar'
  | 'text'
  | 'date'
  | 'time'
  | 'datetime'
  | 'timestamptz'
  | 'binary'
  | 'blob'
  | 'json'
  | 'uuid';

export interface GenericType {
  kind: GenericKind;
  length?: number;
  precision?: number;
  scale?: number;
}

export type ColumnType = Pick<ColumnDef, 'dataType' | 'length' | 'precision' | 'scale'>;

/** Lower-case type name without size or modifiers: `TIMESTAMP(6) WITH TIME ZONE` → `timestamp with time zone`. */
export function baseTypeName(dataType: string): string {
  return dataType
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ unsigned| zerofill/g, '')
    .trim();
}

const NAMES: Record<string, GenericKind> = {
  // booleans
  bool: 'bool',
  boolean: 'bool',
  bit: 'bool',
  // integers
  tinyint: 'int8',
  smallint: 'int16',
  int2: 'int16',
  year: 'int16',
  smallserial: 'int16',
  mediumint: 'int32',
  int: 'int32',
  int4: 'int32',
  integer: 'int32',
  serial: 'int32',
  bigint: 'int64',
  int8: 'int64',
  bigserial: 'int64',
  // exact and approximate numbers
  decimal: 'decimal',
  numeric: 'decimal',
  number: 'decimal',
  money: 'decimal',
  smallmoney: 'decimal',
  real: 'float32',
  float4: 'float32',
  binary_float: 'float32',
  float: 'float64',
  float8: 'float64',
  double: 'float64',
  'double precision': 'float64',
  binary_double: 'float64',
  // text
  char: 'char',
  character: 'char',
  nchar: 'char',
  bpchar: 'char',
  varchar: 'varchar',
  'character varying': 'varchar',
  nvarchar: 'varchar',
  varchar2: 'varchar',
  nvarchar2: 'varchar',
  enum: 'varchar',
  set: 'varchar',
  inet: 'varchar',
  inet4: 'varchar',
  inet6: 'varchar',
  cidr: 'varchar',
  macaddr: 'varchar',
  interval: 'varchar',
  text: 'text',
  tinytext: 'text',
  mediumtext: 'text',
  longtext: 'text',
  ntext: 'text',
  clob: 'text',
  nclob: 'text',
  long: 'text',
  xml: 'text',
  xmltype: 'text',
  citext: 'text',
  // dates and times
  date: 'date',
  time: 'time',
  'time without time zone': 'time',
  'time with time zone': 'time',
  datetime: 'datetime',
  datetime2: 'datetime',
  smalldatetime: 'datetime',
  timestamp: 'datetime',
  'timestamp without time zone': 'datetime',
  'timestamp with local time zone': 'datetime',
  timestamptz: 'timestamptz',
  'timestamp with time zone': 'timestamptz',
  datetimeoffset: 'timestamptz',
  // binary
  binary: 'binary',
  varbinary: 'binary',
  raw: 'binary',
  image: 'blob',
  bytea: 'blob',
  blob: 'blob',
  tinyblob: 'blob',
  mediumblob: 'blob',
  longblob: 'blob',
  'long raw': 'blob',
  // documents and ids
  json: 'json',
  jsonb: 'json',
  uuid: 'uuid',
  uniqueidentifier: 'uuid',
};

/** The generic type of an engine-native column. Unknown types fall back to text. */
export function toGeneric(engine: Engine, col: ColumnType): GenericType {
  const name = baseTypeName(col.dataType);
  if (name.endsWith('[]') || name === 'array') return { kind: 'text' };
  let kind = NAMES[name] ?? 'text';
  const len = col.length !== undefined && col.length > 0 ? col.length : undefined;
  // MySQL BIT(n>1) and SQL Server/MySQL BINARY are byte strings, not flags.
  if (name === 'bit' && engine !== 'mssql' && len !== undefined && len > 1) kind = 'int64';
  if (name === 'tinyint' && engine === 'mssql') kind = 'int16'; // 0..255 does not fit int8
  if (name === 'number') {
    if (col.scale === 0 && col.precision !== undefined) {
      const p = col.precision;
      kind = p <= 4 ? 'int16' : p <= 9 ? 'int32' : p <= 18 ? 'int64' : 'decimal';
      if (kind !== 'decimal') return { kind };
    }
    if (col.precision === undefined) return { kind: 'decimal' };
  }
  if (name === 'float' && engine === 'mssql' && col.precision !== undefined && col.precision <= 24)
    kind = 'float32';
  if (engine === 'sqlite') return sqliteAffinity(name, col);
  switch (kind) {
    case 'decimal':
      return { kind, precision: col.precision, scale: col.scale };
    case 'char':
    case 'varchar':
      if (name === 'enum' || name === 'set') return { kind, length: 255 };
      return { kind, length: len };
    case 'binary':
      return len === undefined ? { kind: 'blob' } : { kind, length: len };
    case 'time':
    case 'datetime':
    case 'timestamptz':
      return { kind, precision: col.precision };
    default:
      return { kind };
  }
}

/** SQLite declared types follow affinity rules: "VARCHAR(20)", "BIGINT", "DOUBLE" and so on. */
function sqliteAffinity(name: string, col: ColumnType): GenericType {
  const known = NAMES[name];
  if (known) {
    if (known === 'varchar' || known === 'char') return { kind: known, length: col.length };
    if (known === 'decimal') return { kind: known, precision: col.precision, scale: col.scale };
    return { kind: known };
  }
  if (name.includes('int')) return { kind: 'int64' };
  if (/char|clob|text/.test(name)) return { kind: 'text' };
  if (name === '' || name.includes('blob')) return { kind: 'blob' };
  if (/real|floa|doub/.test(name)) return { kind: 'float64' };
  return { kind: 'decimal' };
}

const VARCHAR_LIMIT: Partial<Record<Engine, number>> = {
  mysql: 16_383,
  mariadb: 16_383,
  mssql: 4000,
  oracle: 4000,
  postgres: 10_485_760,
};

/** An engine-native column type for a generic type. */
export function fromGeneric(engine: Engine, g: GenericType): ColumnType {
  const limit = VARCHAR_LIMIT[engine];
  const tooLong = (n?: number) => n !== undefined && limit !== undefined && n > limit;
  const ts = (dataType: string) =>
    g.precision !== undefined ? { dataType, precision: Math.min(g.precision, 6) } : { dataType };
  const dec = (dataType: string) =>
    g.precision !== undefined
      ? { dataType, precision: Math.min(g.precision, 38), scale: g.scale ?? 0 }
      : engine === 'mysql' || engine === 'mariadb' || engine === 'mssql'
        ? { dataType, precision: 38, scale: 10 }
        : { dataType };
  switch (engine) {
    case 'mysql':
    case 'mariadb':
      switch (g.kind) {
        case 'bool':
          return { dataType: 'tinyint', length: 1 };
        case 'int8':
          return { dataType: 'tinyint' };
        case 'int16':
          return { dataType: 'smallint' };
        case 'int32':
          return { dataType: 'int' };
        case 'int64':
          return { dataType: 'bigint' };
        case 'decimal':
          return dec('decimal');
        case 'float32':
          return { dataType: 'float' };
        case 'float64':
          return { dataType: 'double' };
        case 'char':
          return (g.length ?? 1) > 255
            ? { dataType: 'varchar', length: g.length }
            : { dataType: 'char', length: g.length ?? 1 };
        case 'varchar':
          return tooLong(g.length)
            ? { dataType: 'longtext' }
            : { dataType: 'varchar', length: g.length ?? 255 };
        case 'text':
          return { dataType: 'longtext' };
        case 'date':
          return { dataType: 'date' };
        case 'time':
          return ts('time');
        case 'datetime':
        case 'timestamptz':
          return ts('datetime');
        case 'binary':
          return (g.length ?? 0) > 65_535
            ? { dataType: 'longblob' }
            : { dataType: 'varbinary', length: g.length ?? 255 };
        case 'blob':
          return { dataType: 'longblob' };
        case 'json':
          return engine === 'mysql' ? { dataType: 'json' } : { dataType: 'longtext' };
        case 'uuid':
          return { dataType: 'char', length: 36 };
      }
      break;
    case 'postgres':
      switch (g.kind) {
        case 'bool':
          return { dataType: 'boolean' };
        case 'int8':
        case 'int16':
          return { dataType: 'smallint' };
        case 'int32':
          return { dataType: 'integer' };
        case 'int64':
          return { dataType: 'bigint' };
        case 'decimal':
          return dec('numeric');
        case 'float32':
          return { dataType: 'real' };
        case 'float64':
          return { dataType: 'double precision' };
        case 'char':
          return { dataType: 'character', length: g.length ?? 1 };
        case 'varchar':
          return g.length === undefined || tooLong(g.length)
            ? { dataType: 'text' }
            : { dataType: 'character varying', length: g.length };
        case 'text':
          return { dataType: 'text' };
        case 'date':
          return { dataType: 'date' };
        case 'time':
          return ts('time without time zone');
        case 'datetime':
          return ts('timestamp without time zone');
        case 'timestamptz':
          return ts('timestamp with time zone');
        case 'binary':
        case 'blob':
          return { dataType: 'bytea' };
        case 'json':
          return { dataType: 'jsonb' };
        case 'uuid':
          return { dataType: 'uuid' };
      }
      break;
    case 'mssql':
      switch (g.kind) {
        case 'bool':
          return { dataType: 'bit' };
        case 'int8':
        case 'int16':
          return { dataType: 'smallint' };
        case 'int32':
          return { dataType: 'int' };
        case 'int64':
          return { dataType: 'bigint' };
        case 'decimal':
          return dec('decimal');
        case 'float32':
          return { dataType: 'real' };
        case 'float64':
          return { dataType: 'float' };
        case 'char':
          return tooLong(g.length)
            ? { dataType: 'nvarchar', length: -1 }
            : { dataType: 'nchar', length: g.length ?? 1 };
        case 'varchar':
          return {
            dataType: 'nvarchar',
            length: g.length === undefined || tooLong(g.length) ? -1 : g.length,
          };
        case 'text':
        case 'json':
          return { dataType: 'nvarchar', length: -1 };
        case 'date':
          return { dataType: 'date' };
        case 'time':
          return ts('time');
        case 'datetime':
          return ts('datetime2');
        case 'timestamptz':
          return ts('datetimeoffset');
        case 'binary':
          return { dataType: 'varbinary', length: (g.length ?? 0) > 8000 ? -1 : (g.length ?? -1) };
        case 'blob':
          return { dataType: 'varbinary', length: -1 };
        case 'uuid':
          return { dataType: 'uniqueidentifier' };
      }
      break;
    case 'oracle':
      switch (g.kind) {
        case 'bool':
          return { dataType: 'number', precision: 1, scale: 0 };
        case 'int8':
          return { dataType: 'number', precision: 3, scale: 0 };
        case 'int16':
          return { dataType: 'number', precision: 5, scale: 0 };
        case 'int32':
          return { dataType: 'number', precision: 10, scale: 0 };
        case 'int64':
          return { dataType: 'number', precision: 19, scale: 0 };
        case 'decimal':
          return dec('number');
        case 'float32':
          return { dataType: 'binary_float' };
        case 'float64':
          return { dataType: 'binary_double' };
        case 'char':
          return tooLong(g.length)
            ? { dataType: 'clob' }
            : { dataType: 'char', length: g.length ?? 1 };
        case 'varchar':
          return g.length === undefined || tooLong(g.length)
            ? { dataType: 'clob' }
            : { dataType: 'varchar2', length: g.length };
        case 'text':
        case 'json':
          return { dataType: 'clob' };
        case 'date':
          return { dataType: 'date' };
        case 'time':
          return { dataType: 'varchar2', length: 20 };
        case 'datetime':
          return ts('timestamp');
        case 'timestamptz':
          return ts('timestamp with time zone');
        case 'binary':
          return (g.length ?? 0) > 2000 || g.length === undefined
            ? { dataType: 'blob' }
            : { dataType: 'raw', length: g.length };
        case 'blob':
          return { dataType: 'blob' };
        case 'uuid':
          return { dataType: 'varchar2', length: 36 };
      }
      break;
    case 'sqlite':
      switch (g.kind) {
        case 'bool':
        case 'int8':
        case 'int16':
        case 'int32':
        case 'int64':
          return { dataType: 'INTEGER' };
        case 'decimal':
          return { dataType: 'NUMERIC' };
        case 'float32':
        case 'float64':
          return { dataType: 'REAL' };
        case 'binary':
        case 'blob':
          return { dataType: 'BLOB' };
        // Declared date types keep their meaning for tools (values are stored as ISO text).
        case 'date':
          return { dataType: 'DATE' };
        case 'time':
          return { dataType: 'TIME' };
        case 'datetime':
        case 'timestamptz':
          return { dataType: 'DATETIME' };
        default:
          return { dataType: 'TEXT' };
      }
  }
  return { dataType: 'text' };
}

/** A target column type for a source column, optionally overridden by a user mapping. */
export function mapColumnType(
  from: Engine,
  to: Engine,
  col: ColumnType,
  overrides?: Record<string, string>,
): ColumnType {
  const override = overrides?.[baseTypeName(col.dataType)];
  if (override) return withSize(to, override, toGeneric(from, col));
  if (from === to)
    return {
      dataType: col.dataType,
      length: col.length,
      precision: col.precision,
      scale: col.scale,
    };
  return fromGeneric(to, toGeneric(from, col));
}

/** A user-chosen type name keeps the size from the source column when that type takes one. */
function withSize(engine: Engine, typeName: string, g: GenericType): ColumnType {
  const t = typeName.trim();
  if (/\(/.test(t)) return { dataType: t };
  const sized = fromGeneric(engine, g);
  const name = baseTypeName(t);
  if (/char|binary|raw/.test(name)) return { dataType: t, length: sized.length ?? g.length };
  if (/^(decimal|numeric|number)$/.test(name))
    return { dataType: t, precision: sized.precision, scale: sized.scale };
  return { dataType: t };
}

/** The default type map for a transfer: each distinct source type → target type name. */
export function defaultTypeMap(
  from: Engine,
  to: Engine,
  cols: ColumnType[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const c of cols) {
    const key = baseTypeName(c.dataType);
    if (key in map) continue;
    map[key] = from === to ? key : fromGeneric(to, toGeneric(from, c)).dataType;
  }
  return map;
}
