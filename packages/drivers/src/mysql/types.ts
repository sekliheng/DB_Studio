import type { ResultColumn } from '../types.js';

// mysql2 column type codes (protocol MYSQL_TYPE_*).
const NAMES: Record<number, string> = {
  0: 'decimal',
  1: 'tinyint',
  2: 'smallint',
  3: 'int',
  4: 'float',
  5: 'double',
  6: 'null',
  7: 'timestamp',
  8: 'bigint',
  9: 'mediumint',
  10: 'date',
  11: 'time',
  12: 'datetime',
  13: 'year',
  14: 'date',
  15: 'varchar',
  16: 'bit',
  245: 'json',
  246: 'decimal',
  247: 'enum',
  248: 'set',
  249: 'tinyblob',
  250: 'mediumblob',
  251: 'longblob',
  252: 'blob',
  253: 'varchar',
  254: 'char',
  255: 'geometry',
};

const BINARY_CHARSET = 63;

export interface MysqlField {
  name: string;
  columnType?: number;
  type?: number;
  characterSet?: number;
  flags?: number;
  table?: string;
  orgTable?: string;
  schema?: string;
}

export function mysqlResultColumn(f: MysqlField): ResultColumn {
  const code = f.columnType ?? f.type ?? 253;
  let dataType = NAMES[code] ?? 'unknown';
  const binary = f.characterSet === BINARY_CHARSET;
  if ([249, 250, 251, 252].includes(code) && !binary) dataType = dataType.replace('blob', 'text');
  if ((code === 253 || code === 254) && binary) dataType = code === 253 ? 'varbinary' : 'binary';
  return {
    name: f.name,
    dataType,
    family: family(code, binary),
    nullable: f.flags != null ? (f.flags & 1) === 0 : undefined,
    table: f.orgTable || f.table || undefined,
    schema: f.schema || undefined,
  };
}

function family(code: number, binary: boolean): ResultColumn['family'] {
  if ([1, 2, 3, 4, 5, 9, 13].includes(code)) return 'number';
  if (code === 8 || code === 0 || code === 246) return 'bigint';
  if (code === 10 || code === 14) return 'date';
  if (code === 11) return 'time';
  if (code === 7 || code === 12) return 'datetime';
  if (code === 245) return 'json';
  if (code === 16 || code === 255) return 'binary';
  if ([249, 250, 251, 252, 253, 254].includes(code)) return binary ? 'binary' : 'string';
  if (code === 247 || code === 248) return 'string';
  return 'other';
}
