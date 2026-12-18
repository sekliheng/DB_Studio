import type { CellPos } from '@/components/grid/Grid';

export interface FindOptions {
  text: string;
  matchCase: boolean;
}

/** Cells whose display text contains the search text, in reading order. */
export function findMatches(
  rowCount: number,
  colCount: number,
  textAt: (pos: CellPos) => string | undefined,
  o: FindOptions,
): CellPos[] {
  if (!o.text) return [];
  const needle = o.matchCase ? o.text : o.text.toLowerCase();
  const out: CellPos[] = [];
  for (let row = 0; row < rowCount; row++)
    for (let col = 0; col < colCount; col++) {
      const s = textAt({ row, col });
      if (s !== undefined && (o.matchCase ? s : s.toLowerCase()).includes(needle))
        out.push({ row, col });
    }
  return out;
}

/** Replace every occurrence of the search text inside `value`. */
export function replaceIn(value: string, o: FindOptions, replacement: string): string {
  if (!o.text) return value;
  const escaped = o.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return value.replace(new RegExp(escaped, o.matchCase ? 'g' : 'gi'), () => replacement);
}
