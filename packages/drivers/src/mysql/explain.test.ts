import { describe, expect, it } from 'vitest';
import { parseMysqlTree } from './explain.js';

describe('parseMysqlTree', () => {
  it('builds the tree from indentation with estimates and actuals', () => {
    const text = [
      '-> Nested loop inner join  (cost=4.5 rows=10) (actual time=0.10..0.90 rows=12 loops=1)',
      '    -> Table scan on c  (cost=1.25 rows=10) (actual time=0.05..0.20 rows=10 loops=1)',
      '    -> Index lookup on o using fk_customer (customer_id=c.id)  (cost=0.3 rows=1) (actual time=0.01..0.02 rows=1 loops=10)',
    ].join('\n');
    const root = parseMysqlTree(text);
    expect(root.operation).toBe('Nested loop inner join');
    expect(root.estimatedCost).toBe(4.5);
    expect(root.actualRows).toBe(12);
    expect(root.children.map((c) => c.object)).toEqual(['c', 'o']);
    expect(root.children[1]!.actualRows).toBe(10);
    expect(root.children[1]!.actualTimeMs).toBeCloseTo(0.2);
  });
});
