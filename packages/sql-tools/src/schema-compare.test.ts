import { describe, expect, it } from 'vitest';
import { compareSchemas, normalizeObject, type SchemaSnapshot } from './schema-compare.js';

const table = (schema: string, cols: string[], extra: Record<string, unknown> = {}) => ({
  schema,
  name: 't',
  columns: cols.map((c) => ({ name: c, dataType: 'int', nullable: true })),
  primaryKey: { columns: [cols[0]] },
  indexes: [],
  uniques: [],
  foreignKeys: [
    { name: 'fk', columns: ['b'], refSchema: schema, refTable: 'p', refColumns: ['id'] },
  ],
  checks: [],
  triggers: [{ name: 'trg' }],
  options: {},
  ...extra,
});

describe('normalizeObject', () => {
  it('ignores location, own-schema references, whitespace and triggers', () => {
    const a = normalizeObject('table', table('shop', ['a', 'b']), { schema: 'shop' });
    const b = normalizeObject(
      'table',
      { ...table('copy', ['a', 'b']), triggers: [] },
      { schema: 'copy' },
    );
    expect(a).toEqual(b);
  });

  it('keeps column and index names', () => {
    const a = normalizeObject('table', table('s', ['a', 'b']), { schema: 's' });
    const b = normalizeObject('table', table('s', ['a', 'c']), { schema: 's' });
    expect(a).not.toEqual(b);
  });

  it('ignores the auto-increment counter and constraint order', () => {
    const t = (n: string, idx: string[]) =>
      normalizeObject(
        'table',
        table('s', ['a', 'b'], {
          options: { autoIncrement: n, engine: 'InnoDB' },
          indexes: idx.map((name) => ({ name, columns: [{ name: 'a' }] })),
        }),
        { schema: 's' },
      );
    expect(t('9', ['i1', 'i2'])).toEqual(t('400', ['i2', 'i1']));
  });

  it('keeps references to other schemas', () => {
    const t = table('shop', ['a', 'b']);
    t.foreignKeys[0]!.refSchema = 'other';
    expect(JSON.stringify(normalizeObject('table', t, { schema: 'shop' }))).toContain('other');
  });

  it('strips the own schema prefix from SQL text', () => {
    const v = (s: string, def: string) =>
      normalizeObject(
        'view',
        { type: 'view', view: { schema: s, name: 'v', definition: def } },
        {
          schema: s,
        },
      );
    expect(v('shop', 'SELECT *\n  FROM shop.customers')).toEqual(
      v('copy', 'SELECT * FROM "copy".customers'),
    );
  });

  it('ignores a sequence current value', () => {
    const s = (start: string) =>
      normalizeObject('sequence', { sequence: { name: 's', start, increment: '1' } }, {});
    expect(s('1')).toEqual(s('500'));
  });
});

describe('compareSchemas', () => {
  it('classifies objects and sorts by type then name', () => {
    const src: SchemaSnapshot = {
      schema: 'a',
      objects: [
        { type: 'view', name: 'v', body: { definition: 'SELECT 1' }, ddl: 'v1' },
        { type: 'table', name: 't', body: table('a', ['a', 'b']), ddl: 't1' },
        { type: 'table', name: 'new', body: table('a', ['x']), ddl: 'n' },
      ],
    };
    const dst: SchemaSnapshot = {
      schema: 'b',
      objects: [
        { type: 'table', name: 't', body: table('b', ['a', 'b', 'c']), ddl: 't2' },
        { type: 'view', name: 'v', body: { definition: 'SELECT  1' }, ddl: 'v2' },
        { type: 'function', name: 'old', ddl: 'f' },
      ],
    };
    expect(compareSchemas(src, dst).map((i) => [i.type, i.name, i.status])).toEqual([
      ['table', 'new', 'sourceOnly'],
      ['table', 't', 'different'],
      ['view', 'v', 'identical'],
      ['function', 'old', 'targetOnly'],
    ]);
  });

  it('compares DDL text when no definition could be read', () => {
    const snap = (schema: string, ddl: string): SchemaSnapshot => ({
      schema,
      objects: [{ type: 'function', name: 'f', ddl }],
    });
    expect(
      compareSchemas(snap('a', 'CREATE FUNCTION a.f()'), snap('b', 'CREATE FUNCTION b.f()'))[0]!
        .status,
    ).toBe('identical');
  });
});
