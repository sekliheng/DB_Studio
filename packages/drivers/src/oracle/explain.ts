import { planId } from '../common/plan.js';
import type { ExplainResult, PlanNode } from '../types.js';
import type { OracleSession } from './session.js';

type Row = {
  ID: number;
  PARENT_ID: number | null;
  OPERATION: string;
  OPTIONS: string | null;
  OBJECT_OWNER: string | null;
  OBJECT_NAME: string | null;
  COST: number | null;
  CARDINALITY: number | null;
  BYTES: number | null;
  ACCESS_PREDICATES: string | null;
  FILTER_PREDICATES: string | null;
};

/** EXPLAIN PLAN into PLAN_TABLE, read back as a tree, then removed. */
export async function explainOracle(s: OracleSession, sql: string): Promise<ExplainResult> {
  const id = `dbs_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await s.raw(`EXPLAIN PLAN SET STATEMENT_ID = '${id}' FOR ${sql}`);
  try {
    const r = await s.raw(
      `SELECT id, parent_id, operation, options, object_owner, object_name, cost, cardinality, bytes,
              access_predicates, filter_predicates
         FROM plan_table WHERE statement_id = :1 ORDER BY id`,
      [id],
    );
    const rows = (r.rows ?? []) as unknown as Row[];
    const nodes = new Map<number, PlanNode>();
    let root: PlanNode | undefined;
    for (const x of rows) {
      const node: PlanNode = {
        id: planId(),
        operation: [x.OPERATION, x.OPTIONS].filter(Boolean).join(' '),
        object: x.OBJECT_NAME
          ? [x.OBJECT_OWNER, x.OBJECT_NAME].filter(Boolean).join('.')
          : undefined,
        estimatedRows: x.CARDINALITY ?? undefined,
        estimatedCost: x.COST ?? undefined,
        details: {
          ...(x.BYTES != null ? { Bytes: x.BYTES } : {}),
          ...(x.ACCESS_PREDICATES ? { Access: x.ACCESS_PREDICATES } : {}),
          ...(x.FILTER_PREDICATES ? { Filter: x.FILTER_PREDICATES } : {}),
        },
        children: [],
      };
      nodes.set(x.ID, node);
      const parent = x.PARENT_ID != null ? nodes.get(x.PARENT_ID) : undefined;
      if (parent) parent.children.push(node);
      else root ??= node;
    }
    if (!root) throw new Error('Oracle returned no plan for this statement.');
    const raw = rows
      .map((x) =>
        `${x.ID} ${' '.repeat(depth(rows, x))}${x.OPERATION} ${x.OPTIONS ?? ''} ${x.OBJECT_NAME ?? ''}`.trimEnd(),
      )
      .join('\n');
    return { root, raw };
  } finally {
    await s.raw('DELETE FROM plan_table WHERE statement_id = :1', [id]).catch(() => undefined);
    // EXPLAIN PLAN does not commit; the delete leaves nothing behind.
    if (!s.inTransaction) await s.conn.commit().catch(() => undefined);
  }
}

function depth(rows: Row[], r: Row): number {
  let d = 0;
  let p = r.PARENT_ID;
  while (p != null) {
    d++;
    p = rows.find((x) => x.ID === p)?.PARENT_ID ?? null;
  }
  return d;
}
