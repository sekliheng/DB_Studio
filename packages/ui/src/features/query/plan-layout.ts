import type { PlanNode } from '@dbstudio/shared';

export const W = 230;
const H = 86;
const GAP_X = 24;
const GAP_Y = 46;

/** Tidy top-down layout: each subtree gets the width of its leaves. */
export function layoutPlan(root: PlanNode): {
  nodes: { node: PlanNode; x: number; y: number; depth: number }[];
  edges: [string, string][];
} {
  const nodes: { node: PlanNode; x: number; y: number; depth: number }[] = [];
  const edges: [string, string][] = [];
  let nextLeaf = 0;
  const place = (n: PlanNode, depth: number): number => {
    let x: number;
    if (!n.children.length) x = nextLeaf++ * (W + GAP_X);
    else {
      const xs = n.children.map((c) => {
        edges.push([n.id, c.id]);
        return place(c, depth + 1);
      });
      x = (xs[0]! + xs.at(-1)!) / 2;
    }
    nodes.push({ node: n, x, y: depth * (H + GAP_Y), depth });
    return x;
  };
  place(root, 0);
  return { nodes, edges };
}
