import { classifyStatement, isWrite } from '@dbstudio/sql-tools';
import { planId } from '../common/plan.js';
import type { ExplainResult, PlanNode } from '../types.js';
import type { MssqlSession } from './session.js';

const ATTR = /([\w:]+)="([^"]*)"/g;
const TAG = /<(\/?)([\w:]+)((?:\s+[\w:]+="[^"]*")*)\s*(\/?)>/g;

const unescape = (v: string) =>
  v
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(ATTR)) out[m[1]!] = unescape(m[2]!);
  return out;
}

const strip = (v?: string) => v?.replace(/^\[|\]$/g, '');
const num = (v?: string) =>
  v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined;

/**
 * Turn a showplan XML document into a plan tree: each <RelOp> is a node, nested by containment.
 * The first <Object> inside an operator names its table/index; <RunTimeCountersPerThread> rows
 * (actual plans) are summed per operator.
 */
export function parseShowplan(xml: string): PlanNode {
  const root: PlanNode = { id: planId(), operation: 'Query', details: {}, children: [] };
  // Stack of open elements; RelOp entries carry their node.
  const stack: { tag: string; node?: PlanNode }[] = [];
  const nearestOp = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.node) return stack[i]!.node;
    return undefined;
  };
  for (const m of xml.matchAll(TAG)) {
    const [, closing, tag, rawAttrs, selfClosing] = m;
    if (closing) {
      while (stack.length && stack.pop()!.tag !== tag);
      continue;
    }
    const a = attrs(rawAttrs ?? '');
    let node: PlanNode | undefined;
    if (tag === 'StmtSimple' && a.StatementText) {
      root.details['Statement'] = a.StatementText.trim();
      if (a.StatementSubTreeCost) root.estimatedCost = num(a.StatementSubTreeCost);
    } else if (tag === 'RelOp') {
      const op = a.PhysicalOp ?? 'Operator';
      node = {
        id: planId(),
        operation: a.LogicalOp && a.LogicalOp !== op ? `${op} (${a.LogicalOp})` : op,
        estimatedRows: num(a.EstimateRows),
        estimatedCost: num(a.EstimatedTotalSubtreeCost),
        details: {
          ...(a.EstimateIO ? { 'Estimated I/O': Number(a.EstimateIO) } : {}),
          ...(a.EstimateCPU ? { 'Estimated CPU': Number(a.EstimateCPU) } : {}),
          ...(a.Parallel === '1' || a.Parallel === 'true' ? { Parallel: true } : {}),
        },
        children: [],
      };
      (nearestOp() ?? root).children.push(node);
    } else if (tag === 'Object') {
      const op = nearestOp();
      if (op && !op.object) {
        op.object = [strip(a.Schema), strip(a.Table)].filter(Boolean).join('.') || strip(a.Index);
        if (a.Index) op.details['Index'] = strip(a.Index)!;
      }
    } else if (tag === 'RunTimeCountersPerThread') {
      const op = nearestOp();
      if (op) {
        op.actualRows = (op.actualRows ?? 0) + (num(a.ActualRows) ?? 0);
        const ms = num(a.ActualElapsedms);
        if (ms != null) op.actualTimeMs = Math.max(op.actualTimeMs ?? 0, ms);
      }
    }
    if (!selfClosing) stack.push({ tag: tag!, node });
  }
  return root.children.length === 1 && !root.details['Statement'] ? root.children[0]! : root;
}

function planXml(result: { recordsets: unknown }): string | undefined {
  const sets = result.recordsets as Record<string, unknown>[][];
  for (let i = sets.length - 1; i >= 0; i--)
    for (const row of sets[i] ?? [])
      for (const v of Object.values(row))
        if (typeof v === 'string' && v.includes('<ShowPlanXML')) return v;
  return undefined;
}

/** SHOWPLAN_XML (estimated) or STATISTICS XML (actual; writes are rolled back). */
export async function explainMssql(
  s: MssqlSession,
  text: string,
  opts: { analyze?: boolean },
): Promise<ExplainResult> {
  const setting = opts.analyze ? 'STATISTICS XML' : 'SHOWPLAN_XML';
  const guard = opts.analyze && isWrite(classifyStatement(text, 'mssql'));
  const nested = s.inTransaction;
  if (guard) await s.raw(nested ? 'SAVE TRANSACTION dbstudio_explain' : 'BEGIN TRANSACTION');
  await s.raw(`SET ${setting} ON`);
  try {
    const xml = planXml(await s.raw(text));
    if (!xml) throw new Error('SQL Server returned no plan for this statement.');
    return { root: parseShowplan(xml), raw: xml };
  } finally {
    await s.raw(`SET ${setting} OFF`).catch(() => undefined);
    if (guard)
      await s.raw(
        nested
          ? 'ROLLBACK TRANSACTION dbstudio_explain'
          : 'IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION',
      );
  }
}
