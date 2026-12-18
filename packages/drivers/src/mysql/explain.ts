import { classifyStatement, isWrite } from '@dbstudio/sql-tools';
import { planId, walkJsonPlan } from '../common/plan.js';
import type { ExplainResult, PlanNode } from '../types.js';
import type { MysqlSession } from './session.js';

/**
 * Parse MySQL's TREE format (EXPLAIN FORMAT=TREE / EXPLAIN ANALYZE):
 *   -> Nested loop inner join  (cost=1.2 rows=3) (actual time=0.1..0.2 rows=3 loops=1)
 *       -> Table scan on c  (cost=0.5 rows=3)
 */
export function parseMysqlTree(text: string): PlanNode {
  const root: PlanNode = { id: planId(), operation: 'Query', details: {}, children: [] };
  const stack: { depth: number; node: PlanNode }[] = [{ depth: -1, node: root }];
  for (const line of text.split('\n')) {
    const idx = line.indexOf('-> ');
    if (idx === -1) {
      // Continuation of the previous node's text (long conditions wrap).
      const prev = stack.at(-1)!.node;
      if (line.trim() && prev !== root)
        prev.details.more = `${prev.details.more ?? ''} ${line.trim()}`.trim();
      continue;
    }
    const depth = idx / 4;
    const body = line.slice(idx + 3);
    const est = /\(cost=([\d.e+]+)(?:\.\.([\d.e+]+))? rows=([\d.e+]+)\)/.exec(body);
    const act = /\(actual time=([\d.e+]+)\.\.([\d.e+]+) rows=([\d.e+]+) loops=(\d+)\)/.exec(body);
    const operationText = body.replace(/\s+\((cost|actual time)=.*$/, '').trim();
    const on = /\b(?:on|scan on|lookup on) ([`\w$.]+)/i.exec(operationText);
    const [op, detail] = operationText.split(/:\s(.*)/s);
    const node: PlanNode = {
      id: planId(),
      operation: op ?? operationText,
      object: on?.[1]?.replace(/`/g, ''),
      estimatedCost: est ? Number(est[2] ?? est[1]) : undefined,
      estimatedRows: est ? Number(est[3]) : undefined,
      actualTimeMs: act ? Number(act[2]) * Number(act[4]) : undefined,
      actualRows: act ? Number(act[3]) * Number(act[4]) : undefined,
      details: detail ? { condition: detail } : {},
      children: [],
    };
    if (act) node.details.loops = Number(act[4]);
    while (stack.length > 1 && stack.at(-1)!.depth >= depth) stack.pop();
    stack.at(-1)!.node.children.push(node);
    stack.push({ depth, node });
  }
  return root.children.length === 1 ? root.children[0]! : root;
}

export async function explainMysql(
  session: MysqlSession,
  sql: string,
  opts: { analyze?: boolean },
): Promise<ExplainResult> {
  const guard = opts.analyze && isWrite(classifyStatement(sql, session.flavor));
  if (guard && !session.inTransaction) await session.conn.query('START TRANSACTION');
  else if (guard) await session.conn.query('SAVEPOINT dbstudio_explain');
  try {
    if (session.flavor === 'mysql') {
      const stmt = opts.analyze ? `EXPLAIN ANALYZE ${sql}` : `EXPLAIN FORMAT=TREE ${sql}`;
      const r = await session.query(stmt);
      const raw = String(r.rows[0]?.[0] ?? '');
      return { root: parseMysqlTree(raw), raw };
    }
    const stmt = opts.analyze ? `ANALYZE FORMAT=JSON ${sql}` : `EXPLAIN FORMAT=JSON ${sql}`;
    const r = await session.query(stmt);
    const raw = String(r.rows[0]?.[0] ?? '{}');
    const nodes = walkJsonPlan('query', JSON.parse(raw));
    const root =
      nodes.length === 1
        ? nodes[0]!
        : { id: planId(), operation: 'Query', details: {}, children: nodes };
    return { root, raw: JSON.stringify(JSON.parse(raw), null, 2) };
  } finally {
    if (guard && session.inTransaction)
      await session.conn.query('ROLLBACK TO SAVEPOINT dbstudio_explain');
    else if (guard) await session.conn.query('ROLLBACK');
  }
}
