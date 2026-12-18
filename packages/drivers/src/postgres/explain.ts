import { classifyStatement, isWrite } from '@dbstudio/sql-tools';
import { planId, scalarDetails } from '../common/plan.js';
import type { ExplainResult, PlanNode } from '../types.js';
import type { PgSession } from './session.js';

const NORMALIZED = new Set([
  'Node Type',
  'Relation Name',
  'Index Name',
  'CTE Name',
  'Function Name',
  'Plans',
  'Total Cost',
  'Plan Rows',
  'Actual Rows',
  'Actual Total Time',
  'Actual Loops',
  'Join Type',
  'Strategy',
]);

function toNode(p: Record<string, unknown>): PlanNode {
  const loops = (p['Actual Loops'] as number | undefined) ?? 1;
  const total = p['Actual Total Time'] as number | undefined;
  let operation = String(p['Node Type']);
  if (p['Join Type'] && p['Join Type'] !== 'Inner') operation += ` (${String(p['Join Type'])})`;
  if (p['Strategy'] && operation === 'Aggregate') operation = `${String(p['Strategy'])} Aggregate`;
  return {
    id: planId(),
    operation,
    object: (p['Relation Name'] ?? p['Index Name'] ?? p['CTE Name'] ?? p['Function Name']) as
      string | undefined,
    estimatedRows: p['Plan Rows'] as number | undefined,
    actualRows: p['Actual Rows'] != null ? (p['Actual Rows'] as number) * loops : undefined,
    estimatedCost: p['Total Cost'] as number | undefined,
    actualTimeMs: total != null ? total * loops : undefined,
    details: {
      ...scalarDetails(p, NORMALIZED),
      ...(p['Index Name'] && p['Relation Name'] ? { 'Index Name': p['Index Name'] as string } : {}),
    },
    children: ((p['Plans'] as Record<string, unknown>[] | undefined) ?? []).map(toNode),
  };
}

export async function explainPostgres(
  s: PgSession,
  sql: string,
  opts: { analyze?: boolean },
): Promise<ExplainResult> {
  const options = opts.analyze ? 'FORMAT JSON, ANALYZE, BUFFERS' : 'FORMAT JSON';
  const stmt = `EXPLAIN (${options}) ${sql}`;
  // EXPLAIN ANALYZE executes the statement: roll writes back.
  const guard = opts.analyze && isWrite(classifyStatement(sql, 'postgres'));
  const nested = s.inTransaction;
  if (guard) await s.query(nested ? 'SAVEPOINT dbstudio_explain' : 'BEGIN');
  try {
    const r = await s.query(stmt);
    const raw = r.rows[0]?.[0];
    const json = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
      Plan: Record<string, unknown>;
      'Planning Time'?: number;
      'Execution Time'?: number;
    }[];
    const top = json[0]!;
    const root = toNode(top.Plan);
    if (top['Planning Time'] != null) root.details['Planning Time (ms)'] = top['Planning Time'];
    if (top['Execution Time'] != null) root.details['Execution Time (ms)'] = top['Execution Time'];
    return { root, raw: JSON.stringify(json, null, 2) };
  } finally {
    if (guard) await s.query(nested ? 'ROLLBACK TO SAVEPOINT dbstudio_explain' : 'ROLLBACK');
  }
}
