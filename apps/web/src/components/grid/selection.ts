export interface CellPos {
  row: number;
  col: number;
}

export interface GridSelection {
  anchor: CellPos;
  focus: CellPos;
}

export function selectionBounds(sel: GridSelection) {
  return {
    r0: Math.min(sel.anchor.row, sel.focus.row),
    r1: Math.max(sel.anchor.row, sel.focus.row),
    c0: Math.min(sel.anchor.col, sel.focus.col),
    c1: Math.max(sel.anchor.col, sel.focus.col),
  };
}
