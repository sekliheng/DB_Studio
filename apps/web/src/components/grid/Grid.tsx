import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { CellValue, ResultColumn } from '@dbstudio/shared';
import { cn } from '@/lib/utils';
import { DEFAULT_FONT_SIZE, useSettings } from '@/stores/settings';
import { formatCell, rowsToTsv } from './format';
import { selectionBounds, type CellPos, type GridSelection } from './selection';

export type { CellPos, GridSelection } from './selection';

export interface GridColumn extends Pick<ResultColumn, 'name' | 'dataType'> {
  family?: ResultColumn['family'];
}

export interface GridApi {
  focus(): void;
  scrollTo(pos: CellPos): void;
}

export interface GridProps {
  columns: GridColumn[];
  /** The first N columns stay visible while scrolling sideways. */
  pinned?: number;
  /** Column widths by name (controlled); resizing reports through onColumnResize. */
  widths?: Record<string, number>;
  onColumnResize?(name: string, width: number): void;
  apiRef?: Ref<GridApi>;
  onPaste?(e: React.ClipboardEvent, sel: GridSelection | null): void;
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
  /** Extra attributes for a cell (title, data-*). */
  cellProps?(pos: CellPos): Record<string, string | undefined> | undefined;
  rowClassName?(row: number): string | undefined;
  /** Header click (sorting). */
  onHeaderClick?(col: number, e: React.MouseEvent): void;
  headerSuffix?(col: number): ReactNode;
  /** Extra keyboard handling; return true when handled. */
  onKeyDown?(e: React.KeyboardEvent, sel: GridSelection | null): boolean | void;
  className?: string;
  'aria-label'?: string;
}

function isTextField(t: EventTarget): boolean {
  const el = t as HTMLElement;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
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
  const dateFormat = useSettings((s) => s.dateFormat);
  const scale = useSettings((s) => s.fontSize) / DEFAULT_FONT_SIZE;
  const rowHeight = Math.round(ROW_HEIGHT[density] * scale);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [ownWidths, setOwnWidths] = useState<Record<string, number>>({});
  const widths = props.widths ?? ownWidths;
  const pinned = Math.min(props.pinned ?? 0, columns.length);
  const [ownSel, setOwnSel] = useState<GridSelection | null>(null);
  const sel = props.selection !== undefined ? props.selection : ownSel;
  const setSel = (s: GridSelection | null) => {
    setOwnSel(s);
    props.onSelectionChange?.(s);
  };

  const colWidths = useMemo(
    () => columns.map((c) => widths[c.name] ?? initialWidth(c)),
    [columns, widths],
  );
  const pinLeft = useMemo(() => {
    const out: number[] = [];
    let x = 0;
    for (let i = 0; i < pinned; i++) {
      out.push(x);
      x += colWidths[i]!;
    }
    out.push(x);
    return out;
  }, [colWidths, pinned]);
  const pinnedWidth = pinLeft[pinned] ?? 0;

  // TanStack Virtual returns a mutable instance the React Compiler cannot memoize; that is expected.
  // eslint-disable-next-line react-hooks/incompatible-library
  const rows = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });
  // Unpinned columns only; their region starts after the row header and pinned columns.
  const cols = useVirtualizer({
    horizontal: true,
    count: columns.length - pinned,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => colWidths[i + pinned] ?? 140,
    scrollMargin: pinnedWidth,
    overscan: 4,
  });

  // Row sizes are cached by the virtualizer.
  useLayoutEffect(() => rows.measure(), [rows, rowHeight]);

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
    const name = columns[i]!.name;
    const move = (e: PointerEvent) => {
      const w = Math.max(40, startW + e.clientX - startX);
      setOwnWidths((ws) => ({ ...ws, [name]: w }));
      props.onColumnResize?.(name, w);
      if (i >= pinned) cols.resizeItem(i - pinned, w);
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
    if (p.col >= pinned) cols.scrollToIndex(p.col - pinned, { align: 'auto' });
  };
  useImperativeHandle(props.apiRef, () => ({
    focus: () => scrollRef.current?.focus({ preventScroll: true }),
    scrollTo,
  }));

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

  const totalWidth = cols.getTotalSize() + pinnedWidth + ROW_HEADER;
  const pinnedIdx = Array.from({ length: pinned }, (_, i) => i);

  const headerCell = (i: number, left: number, width: number) => {
    const c = columns[i]!;
    return (
      <div
        key={i}
        role="columnheader"
        title={`${c.name} (${c.dataType})`}
        onClick={(e) => props.onHeaderClick?.(i, e)}
        className={cn(
          'absolute top-0 flex h-full items-center gap-1 border-r px-2 hover:bg-muted',
          i === pinned - 1 && 'border-r-2 border-r-primary/30',
        )}
        style={{ left, width }}
      >
        <span className="truncate">{c.name}</span>
        {props.headerSuffix?.(i)}
        <span
          className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            resize(i, e.clientX, width);
          }}
          onClick={(e) => e.stopPropagation()}
        />
      </div>
    );
  };

  const bodyCell = (
    row: number,
    col: number,
    left: number,
    width: number,
    values: CellValue[] | undefined,
    lastPinned = false,
  ) => {
    const pos = { row, col };
    const value = values?.[col];
    const custom = props.renderCell?.(pos, value);
    const f = values
      ? formatCell(value, nullDisplay, 500, columns[col]?.family === 'datetime' ? dateFormat : '')
      : { text: '', kind: 'text' as const };
    const focused = sel?.focus.row === row && sel.focus.col === col;
    const selected = inSel(row, col);
    return (
      <div
        key={col}
        role="gridcell"
        aria-selected={selected}
        aria-colindex={col + 1}
        className={cn(
          'absolute top-0 flex h-full items-center overflow-hidden whitespace-nowrap border-r border-border/60 px-2',
          f.kind === 'number' && 'justify-end tabular-nums',
          f.kind === 'null' && 'italic text-muted-foreground',
          (f.kind === 'binary' || f.kind === 'json') && 'text-sky-700 dark:text-sky-400',
          selected && 'bg-primary/12',
          focused && 'outline outline-2 -outline-offset-2 outline-primary',
          !values && 'animate-pulse bg-muted/50',
          lastPinned && 'border-r-2 border-r-primary/30',
          props.cellClassName?.(pos),
        )}
        style={{ left, width }}
        {...props.cellProps?.(pos)}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          setSel(
            e.shiftKey && sel ? { anchor: sel.anchor, focus: pos } : { anchor: pos, focus: pos },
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
  };

  return (
    <div
      ref={scrollRef}
      role="grid"
      aria-label={props['aria-label']}
      aria-rowcount={rowCount + 1}
      aria-colcount={columns.length}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPaste={(e) => {
        // A paste inside a cell editor (or any text field in the grid) belongs to that field:
        // the browser inserts the text at the cursor.
        if (isTextField(e.target)) return;
        props.onPaste?.(e, sel);
      }}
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
          {pinned > 0 && (
            <div
              className="sticky z-10 bg-panel"
              style={{ left: ROW_HEADER, width: pinnedWidth, flex: 'none' }}
            >
              {pinnedIdx.map((i) => headerCell(i, pinLeft[i]!, colWidths[i]!))}
            </div>
          )}
          <div className="relative flex-1">
            {vCols.map((vc) => headerCell(vc.index + pinned, vc.start - pinnedWidth, vc.size))}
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
              {pinned > 0 && (
                <div
                  className="sticky z-[5] bg-background"
                  style={{ left: ROW_HEADER, width: pinnedWidth, flex: 'none' }}
                >
                  {pinnedIdx.map((i) =>
                    bodyCell(vr.index, i, pinLeft[i]!, colWidths[i]!, values, i === pinned - 1),
                  )}
                </div>
              )}
              <div className="relative flex-1">
                {vCols.map((vc) =>
                  bodyCell(vr.index, vc.index + pinned, vc.start - pinnedWidth, vc.size, values),
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
