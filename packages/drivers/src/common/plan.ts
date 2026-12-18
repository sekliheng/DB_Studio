import type { PlanNode } from '../types.js';

let counter = 0;
export function planId(): string {
  return `n${++counter}`;
}

export function scalarDetails(
  obj: Record<string, unknown>,
  skip: Set<string>,
): PlanNode['details'] {
  const out: PlanNode['details'] = {};
  for (const [k, v] of Object.entries(obj)) {
    if (skip.has(k) || v == null) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) out[k] = v.join(', ');
  }
  return out;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

/**
 * Generic walker for JSON plans shaped like MySQL/MariaDB `FORMAT=JSON`: objects with a
 * `table_name` become table nodes; other nested objects become operation nodes named after their key.
 */
export function walkJsonPlan(name: string, value: unknown): PlanNode[] {
  if (Array.isArray(value)) return value.flatMap((v) => walkJsonPlan(name, v));
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  const children: PlanNode[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && !(Array.isArray(v) && v.every((x) => typeof x !== 'object')))
      children.push(...walkJsonPlan(k, v));
  }
  // "nested_loop": [{ table: {...} }, …] → the wrapper objects add nothing; flatten them.
  if (name === 'table' || 'table_name' in obj) {
    const cost = obj.cost_info as Record<string, unknown> | undefined;
    return [
      {
        id: planId(),
        operation: `${String(obj.access_type ?? 'table')} scan`.replace(
          /^ALL scan$/,
          'Full table scan',
        ),
        object: obj.table_name as string | undefined,
        estimatedRows: num(obj.rows_examined_per_scan ?? obj.rows),
        actualRows: num(obj.r_rows),
        estimatedCost: num(cost?.prefix_cost ?? cost?.read_cost ?? obj.cost),
        actualTimeMs: num(obj.r_table_time_ms ?? obj.r_total_time_ms),
        details: scalarDetails(obj, new Set(['table_name'])),
        children,
      },
    ];
  }
  const details = scalarDetails(obj, new Set());
  if (!Object.keys(details).length && children.length === 1) return children;
  if (!Object.keys(details).length && !children.length) return [];
  return [
    {
      id: planId(),
      operation: name.replace(/_/g, ' '),
      estimatedCost: num(
        (obj.cost_info as Record<string, unknown> | undefined)?.query_cost ?? obj.cost,
      ),
      actualTimeMs: num(obj.r_total_time_ms),
      details,
      children,
    },
  ];
}
