import { describe, expect, it } from 'vitest';
import type { TableStructure } from '@dbstudio/shared';
import { checkModel, entityToTable, layoutModel, modelTables, reverseModel } from './model.js';

let n = 0;
const ids = () => `id${++n}`;

const table = (t: Partial<TableStructure> & { name: string }): TableStructure => ({
  schema: 'shop',
  columns: [],
  indexes: [],
  foreignKeys: [],
  uniques: [],
  checks: [],
  triggers: [],
  options: {},
  ...t,
});

const customers = table({
  name: 'customers',
  columns: [
    { name: 'id', dataType: 'int', nullable: false, autoIncrement: true, unsigned: true },
    { name: 'email', dataType: 'varchar', length: 200, nullable: false, collation: 'utf8mb4_bin' },
  ],
  primaryKey: { name: 'PRIMARY', columns: ['id'] },
  uniques: [{ name: 'uq_email', columns: [{ name: 'email' }], unique: true }],
  options: { engine: 'InnoDB' },
});
const profiles = table({
  name: 'profiles',
  columns: [
    { name: 'customer_id', dataType: 'int', nullable: false, unsigned: true },
    { name: 'bio', dataType: 'text', nullable: true },
  ],
  primaryKey: { columns: ['customer_id'] },
  foreignKeys: [
    {
      name: 'fk_prof',
      columns: ['customer_id'],
      refTable: 'customers',
      refColumns: ['id'],
      onDelete: 'CASCADE',
    },
  ],
});
const orders = table({
  name: 'orders',
  columns: [
    { name: 'id', dataType: 'int', nullable: false },
    { name: 'customer_id', dataType: 'int', nullable: true },
    { name: 'placed', dataType: 'datetime', nullable: false },
  ],
  primaryKey: { columns: ['id'] },
  indexes: [{ name: 'ix_placed', columns: [{ name: 'placed', order: 'desc' }], unique: false }],
  foreignKeys: [
    { name: 'fk_cust', columns: ['customer_id'], refTable: 'customers', refColumns: ['id'] },
    {
      name: 'fk_ext',
      columns: ['customer_id'],
      refSchema: 'other',
      refTable: 'people',
      refColumns: ['id'],
    },
  ],
  checks: [{ name: 'ck', expression: 'id > 0' }],
});

describe('reverse and forward engineering', () => {
  const doc = reverseModel('mysql', [customers, profiles, orders], { schema: 'shop' }, ids);

  it('turns foreign keys into relationships with cardinality', () => {
    expect(doc.entities.map((e) => e.name)).toEqual(['customers', 'profiles', 'orders']);
    const card = Object.fromEntries(doc.relationships.map((r) => [r.name, r.cardinality]));
    expect(card).toEqual({ fk_prof: '1:1', fk_cust: '1:N' });
  });

  it('round-trips tables without losing details', () => {
    const at = { schema: 'shop' };
    const back = modelTables(doc, at);
    const strip = (t: TableStructure) => ({
      ...t,
      foreignKeys: t.foreignKeys.map((f) => ({ ...f, refSchema: f.refSchema ?? 'shop' })),
    });
    expect(back.map(strip)).toEqual([customers, profiles, orders].map(strip));
  });

  it('lays out parents to the left of children', () => {
    const x = Object.fromEntries(doc.entities.map((e) => [e.name, e.x]));
    expect(x.customers).toBe(0);
    expect(x.orders).toBeGreaterThan(0);
    expect(x.profiles).toBe(x.orders);
  });

  it('adds a junction table for N:M relationships', () => {
    const [c, , o] = doc.entities;
    const nm = {
      ...doc,
      relationships: [
        ...doc.relationships,
        {
          id: 'r9',
          name: 'customer_order_tags',
          from: c!.id,
          to: o!.id,
          cardinality: 'N:M' as const,
          columns: [],
        },
      ],
    };
    const j = modelTables(nm).at(-1)!;
    expect(j.name).toBe('customer_order_tags');
    expect(j.primaryKey?.columns).toEqual(['customers_id', 'orders_id']);
    expect(j.columns.every((col) => !col.nullable && !col.autoIncrement)).toBe(true);
    expect(j.foreignKeys.map((f) => [f.refTable, f.onDelete])).toEqual([
      ['customers', 'CASCADE'],
      ['orders', 'CASCADE'],
    ]);
  });

  it('drops a kept identity when auto-increment is switched off', () => {
    const e = {
      ...doc.entities[0]!,
      columns: [
        { ...doc.entities[0]!.columns[0]!, autoIncrement: false, native: { identity: 'always' } },
      ],
    };
    expect(entityToTable(doc, e).columns[0]!.identity).toBeUndefined();
  });

  it('reports problems', () => {
    const bad = layoutModel({
      ...doc,
      entities: [...doc.entities, { ...doc.entities[0]!, id: 'dup', columns: [] }],
      relationships: [
        { id: 'r', from: 'dup', to: doc.entities[0]!.id, cardinality: '1:N', columns: [] },
      ],
    });
    expect(checkModel(bad).map((p) => p.code)).toEqual([
      'duplicateTable',
      'noColumns',
      'relationshipColumns',
    ]);
  });
});
