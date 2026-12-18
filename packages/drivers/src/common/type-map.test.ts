import { describe, expect, it } from 'vitest';
import { defaultTypeMap, mapColumnType, toGeneric } from './type-map.js';

describe('cross-engine type mapping', () => {
  it('maps common MySQL types to PostgreSQL, SQL Server and Oracle', () => {
    const v = { dataType: 'varchar', length: 80 };
    expect(mapColumnType('mysql', 'postgres', v)).toEqual({
      dataType: 'character varying',
      length: 80,
    });
    expect(mapColumnType('mysql', 'mssql', v)).toEqual({ dataType: 'nvarchar', length: 80 });
    expect(mapColumnType('mysql', 'oracle', v)).toEqual({ dataType: 'varchar2', length: 80 });
    expect(
      mapColumnType('mysql', 'postgres', { dataType: 'decimal', precision: 10, scale: 2 }),
    ).toEqual({
      dataType: 'numeric',
      precision: 10,
      scale: 2,
    });
    expect(mapColumnType('mysql', 'postgres', { dataType: 'datetime' }).dataType).toBe(
      'timestamp without time zone',
    );
    expect(mapColumnType('mysql', 'sqlite', { dataType: 'bigint' }).dataType).toBe('INTEGER');
  });

  it('maps PostgreSQL and Oracle specifics', () => {
    expect(mapColumnType('postgres', 'mysql', { dataType: 'jsonb' }).dataType).toBe('json');
    expect(mapColumnType('postgres', 'mssql', { dataType: 'text' })).toEqual({
      dataType: 'nvarchar',
      length: -1,
    });
    expect(
      mapColumnType('postgres', 'mysql', { dataType: 'character varying', length: 20000 }).dataType,
    ).toBe('longtext');
    expect(toGeneric('oracle', { dataType: 'number', precision: 10, scale: 0 }).kind).toBe('int64');
    expect(toGeneric('oracle', { dataType: 'timestamp(6) with time zone' }).kind).toBe(
      'timestamptz',
    );
    expect(
      mapColumnType('oracle', 'postgres', { dataType: 'number', precision: 9, scale: 0 }).dataType,
    ).toBe('integer');
  });

  it('applies user overrides with the source size and lists default mappings', () => {
    expect(
      mapColumnType(
        'mysql',
        'postgres',
        { dataType: 'varchar', length: 50 },
        { varchar: 'citext' },
      ),
    ).toEqual({
      dataType: 'citext',
    });
    expect(
      mapColumnType('mysql', 'mssql', { dataType: 'varchar', length: 50 }, { varchar: 'varchar' }),
    ).toEqual({
      dataType: 'varchar',
      length: 50,
    });
    expect(
      defaultTypeMap('mysql', 'postgres', [
        { dataType: 'int' },
        { dataType: 'varchar', length: 5 },
      ]),
    ).toEqual({
      int: 'integer',
      varchar: 'character varying',
    });
  });
});
