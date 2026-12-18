import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { CellValue, ResultColumn } from '@dbstudio/shared';
import { cn } from '@/lib/utils';
import { useSettings } from '@/stores/settings';
import { formatCell, rowsToTsv } from './format';
import { selectionBounds, type CellPos, type GridSelection } from './selection';

export type { CellPos, GridSelection } from './selection';

export interface GridColumn extends Pick<ResultColumn, 'name' | 'dataType'> {
  family?: ResultColumn['family'];
}

export interface GridProps {
  columns: GridColumn[];
  rowCount: number;
  /** Row values; undefined renders a loading placeholder (server-side paging). */
  getRow(index: number): CellValue[] | undefined;
  /** Called with the visible row range so a pager can fetch it. */
  onVisibleRange?(start: number, end: number): void;
  selection?: GridSelection | null;
  onSelectionChange?(sel: GridSelection | null): void;
  onCellDoubleClick?(pos: CellPos): void;
  onCellContextMenu?(pos: CellPos, e: React.MouseEvent): void;
  /** Override rendering of a cell (editors, pending-change highlights). */
  renderCell?(pos: CellPos, value: CellValue | undefined): ReactNode | undefined;
  cellClassName?(pos: CellPos): string | undefined;
  rowClassName?(row: number): string | undefined;
  /** Header click (sorting). */
  onHeaderClick?(col: number, e: React.MouseEvent): void;
  headerSuffix?(col: number): ReactNode;
  /** Extra keyboard handling; return true when handled. */
  onKeyDown?(e: React.KeyboardEvent, sel: GridSelection | null): boolean | void;
  className?: string;
  'aria-label'?: string;
}

const ROW_HEIGHT = { compact: 22, normal: 26, comfortable: 32 } as const;
const ROW_HEADER = 52;

function initialWidth(c: GridColumn): number {
  const byType =
    c.family === 'number' || c.family === 'bigint'
      ? 90
      : c.family === 'boolean'
        ? 70
        : c.family === 'datetime'
          ? 170
          : 140;
  return Math.min(320, Math.max(byType, c.name.length * 8 + 32));
}

/**
 * Virtualized data grid (rows and columns), for millions of rows. Read-only by itself; editing,
 * paging and highlights plug in through props.
 */
export function Grid(props: GridProps) {
  const { columns, rowCount, getRow } = props;
  const density = useSettings((s) => s.gridDensity);
  const nullDisplay = useSettings((s) => s.nullDisplay);
  const rowHeight = ROW_HEIGHT[density];
  const scrollRef = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [ownSel, setOwnSel] = useState<GridSelection | null>(null);
  const sel = props.selection !== undefined ? props.selection : ownSel;
  const setSel = (s: GridSelection | null) => {
    setOwnSel(s);
    props.onSelectionChange?.(s);
  };

  const colWidths = useMemo(
    () => columns.map((c, i) => widths[`${i}:${c.name}`] ?? initialWidth(c)),
    [columns, widths],
  );

  // TanStack Virtual returns a mutable instance the React Compiler cannot memoize; that is expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const rows = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });
  const cols = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => colWidths[i] ?? 140,
    overscan: 4,
  });

  const vRows = rows.getVirtualItems();
  const vCols = cols.getVirtualItems();
  const first = vRows[0]?.index;
  const last = vRows.at(-1)?.index;
  const lastRange = useRef('');
  if (props.onVisibleRange && first != null && last != null) {
    const key = `${first}-${last}`;
    if (key !== lastRange.current) {
      lastRange.current = key;
      queueMicrotask(() => props.onVisibleRange?.(first, last));
    }
  }

  const resize = (i: number, startX: number, startW: number) => {
    const move = (e: PointerEvent) => {
      const w = Math.max(40, startW + e.clientX - startX);
      setWidths((ws) => ({ ...ws, [`${i}:${columns[i]!.name}`]: w }));
      cols.resizeItem(i, w);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const inSel = useCallback(
    (r: number, c: number) => {
      if (!sel) return false;
      const b = selectionBounds(sel);
      return r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1;
    },
    [sel],
  );

  const scrollTo = (p: CellPos) => {
    rows.scrollToIndex(p.row, { align: 'auto' });
    cols.scrollToIndex(p.col, { align: 'auto' });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (props.onKeyDown?.(e, sel)) return;
    if (!sel || !rowCount || !columns.length) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      const b = selectionBounds(sel);
      const out: (CellValue | undefined)[][] = [];
      for (let r = b.r0; r <= b.r1 && out.length < 100_000; r++)
        out.push((getRow(r) ?? []).slice(b.c0, b.c1 + 1));
      void navigator.clipboard.writeText(rowsToTsv(null, out));
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSel({ anchor: { row: 0, col: 0 }, focus: { row: rowCount - 1, col: columns.length - 1 } });
      return;
    }
    const d: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      PageUp: [-20, 0],
      PageDown: [20, 0],
      Home: [0, -columns.length],
      End: [0, columns.length],
    };
    const delta = d[e.key];
    if (!delta) return;
    e.preventDefault();
    const f = sel.focus;
    const next = {
      row: Math.max(0, Math.min(rowCount - 1, f.row + delta[0] * (mod && delta[0] ? rowCount : 1))),
      col: Math.max(0, Math.min(columns.length - 1, f.col + delta[1])),
    };
    setSel(e.shiftKey ? { anchor: sel.anchor, focus: next } : { anchor: next, focus: next });
    scrollTo(next);
  };

  const totalWidth = cols.getTotalSize() + ROW_HEADER;

  return (
    <div
      ref={scrollRef}
      role="grid"
      aria-label={props['aria-label']}
      aria-rowcount={rowCount + 1}
      aria-colcount={columns.length}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={cn(
        'relative h-full overflow-auto bg-background text-xs outline-none',
        props.className,
      )}
    >
      <div
        style={{ width: totalWidth, height: rows.getTotalSize() + rowHeight, position: 'relative' }}
      >
        {/* header */}
        <div
          role="row"
          className="sticky top-0 z-20 flex border-b bg-panel font-medium"
          style={{ height: rowHeight, width: totalWidth }}
        >
          <div
            className="sticky left-0 z-10 border-r bg-panel"
            style={{ width: ROW_HEADER, flex: 'none' }}
          />
          <div className="relative flex-1">
            {vCols.map((vc) => {
              const c = columns[vc.index]!;
              return (
                <div
                  key={vc.key}
                  role="columnheader"
                  title={`${c.name} (${c.dataType})`}
                  onClick={(e) => props.onHeaderClick?.(vc.index, e)}
                  className="absolute top-0 flex h-full items-center gap-1 border-r px-2 hover:bg-muted"
                  style={{ left: vc.start, width: vc.size }}
                >
                  <span className="truncate">{c.name}</span>
                  {props.headerSuffix?.(vc.index)}
                  <span
                    className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      resize(vc.index, e.clientX, vc.size);
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                </div>
              );
            })}
          </div>
        </div>
        {/* body */}
        {vRows.map((vr) => {
          const values = getRow(vr.index);
          const rowSelected = sel && inSel(vr.index, 0) && inSel(vr.index, columns.length - 1);
          return (
            <div
              key={vr.key}
              role="row"
              aria-rowindex={vr.index + 2}
              className={cn(
                'absolute left-0 flex border-b border-border/60',
                props.rowClassName?.(vr.index),
              )}
              style={{ top: vr.start + rowHeight, height: vr.size, width: totalWidth }}
            >
              <div
                role="rowheader"
                className={cn(
                  'sticky left-0 z-10 flex items-center justify-end border-r bg-panel px-1.5 tabular-nums text-muted-foreground',
                  rowSelected && 'bg-primary/15 text-foreground',
                )}
                style={{ width: ROW_HEADER, flex: 'none' }}
                onClick={(e) =>
                  setSel({
                    anchor: e.shiftKey && sel ? sel.anchor : { row: vr.index, col: 0 },
                    focus: { row: vr.index, col: columns.length - 1 },
                  })
                }
              >
                {vr.index + 1}
              </div>
              <div className="relative flex-1">
                {vCols.map((vc) => {
                  const pos = { row: vr.index, col: vc.index };
                  const value = values?.[vc.index];
                  const custom = props.renderCell?.(pos, value);
                  const f = values
                    ? formatCell(value, nullDisplay)
                    : { text: '', kind: 'text' as const };
                  const focused = sel?.focus.row === vr.index && sel.focus.col === vc.index;
                  return (
                    <div
                      key={vc.key}
                      role="gridcell"
                      aria-selected={inSel(vr.index, vc.index)}
                      className={cn(
                        'absolute top-0 flex h-full items-center overflow-hidden whitespace-nowrap border-r border-border/60 px-2',
                        f.kind === 'number' && 'justify-end tabular-nums',
                        f.kind === 'null' && 'italic text-muted-foreground',
                        (f.kind === 'binary' || f.kind === 'json') &&
                          'text-sky-700 dark:text-sky-400',
                        inSel(vr.index, vc.index) && 'bg-primary/12',
                        focused && 'outline outline-2 -outline-offset-2 outline-primary',
                        !values && 'animate-pulse bg-muted/50',
                        props.cellClassName?.(pos),
                      )}
                      style={{ left: vc.start, width: vc.size }}
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        setSel(
                          e.shiftKey && sel
                            ? { anchor: sel.anchor, focus: pos }
                            : { anchor: pos, focus: pos },
                        );
                      }}
                      onDoubleClick={() => props.onCellDoubleClick?.(pos)}
                      onContextMenu={(e) => {
                        if (!inSel(pos.row, pos.col)) setSel({ anchor: pos, focus: pos });
                        props.onCellContextMenu?.(pos, e);
                      }}
                    >
                      {custom ?? <span className="truncate">{f.text}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
