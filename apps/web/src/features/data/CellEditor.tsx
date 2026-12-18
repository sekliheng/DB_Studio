import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Link2, Maximize2 } from 'lucide-react';
import type { CellValue, WriteValue } from '@dbstudio/shared';
import { fromEditText, toEditText, type EditColumn } from './columns';

export type MoveAfter = 'down' | 'up' | 'right' | 'left' | null;

export interface CellEditorProps {
  column: EditColumn;
  value: CellValue | WriteValue | undefined;
  /** Replaces the value when editing starts by typing a character. */
  initialText?: string;
  onCommit(v: WriteValue, move: MoveAfter): void;
  onCancel(): void;
  onOpenDialog?(): void;
  onLookup?(): void;
}

const NULL_OPTION = '\u0000null';

/** `2024-01-02 10:20:30` <-> `2024-01-02T10:20:30` for the native picker. */
const toLocalInput = (s: string) => s.replace(' ', 'T').slice(0, 19);
const fromLocalInput = (s: string) => (s.length === 16 ? `${s}:00` : s).replace('T', ' ');

/** Inline editor rendered inside the focused grid cell. */
export function CellEditor(p: CellEditorProps) {
  const { t } = useTranslation();
  const col = p.column;
  const [text, setText] = useState(p.initialText ?? toEditText(p.value));
  const picker = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  const commit = (v: WriteValue, move: MoveAfter) => {
    if (done.current) return;
    done.current = true;
    p.onCommit(v, move);
  };
  const keys = (e: React.KeyboardEvent, value: () => WriteValue) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      done.current = true;
      p.onCancel();
    } else if (e.key === 'Enter' && !e.altKey) {
      e.preventDefault();
      commit(value(), e.shiftKey ? 'up' : 'down');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      commit(value(), e.shiftKey ? 'left' : 'right');
    }
  };

  const options = col.def?.enumValues ?? (col.family === 'boolean' ? ['true', 'false'] : undefined);
  if (options) {
    const current = p.value === null ? NULL_OPTION : toEditText(p.value);
    const parse = (s: string): WriteValue =>
      s === NULL_OPTION ? null : col.family === 'boolean' ? s === 'true' : s;
    return (
      <select
        autoFocus
        aria-label={col.name}
        defaultValue={current}
        className="h-full w-full bg-background text-xs outline-none"
        onChange={(e) => commit(parse(e.target.value), null)}
        onBlur={(e) => commit(parse(e.target.value), null)}
        onKeyDown={(e) => keys(e, () => parse((e.target as HTMLSelectElement).value))}
      >
        {col.def?.nullable !== false && <option value={NULL_OPTION}>NULL</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }

  const inputType = col.family === 'date' ? 'date' : col.family === 'time' ? 'time' : 'text';
  const value = () => fromEditText(text, col);
  return (
    <div className="flex h-full w-full items-center gap-0.5 bg-background">
      <input
        autoFocus
        aria-label={col.name}
        type={inputType}
        step={inputType === 'time' ? 1 : undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => {
          if (p.initialText !== undefined) {
            const len = e.target.value.length;
            if (inputType === 'text') e.target.setSelectionRange(len, len);
          } else if (inputType === 'text') e.target.select();
        }}
        onBlur={() => commit(value(), null)}
        onKeyDown={(e) => keys(e, value)}
        className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-xs outline-none"
      />
      {col.family === 'datetime' && (
        <>
          <button
            type="button"
            tabIndex={-1}
            title={t('data.pickDateTime')}
            className="text-muted-foreground hover:text-foreground"
            onMouseDown={(e) => {
              e.preventDefault();
              picker.current?.showPicker();
            }}
          >
            <CalendarClock className="size-3.5" />
          </button>
          <input
            ref={picker}
            type="datetime-local"
            step={1}
            tabIndex={-1}
            aria-hidden
            className="pointer-events-none absolute size-0 opacity-0"
            defaultValue={toLocalInput(text)}
            onChange={(e) => e.target.value && setText(fromLocalInput(e.target.value))}
          />
        </>
      )}
      {p.onLookup && (
        <button
          type="button"
          tabIndex={-1}
          title={t('data.lookup')}
          className="text-muted-foreground hover:text-foreground"
          onMouseDown={(e) => {
            e.preventDefault();
            done.current = true;
            p.onLookup?.();
          }}
        >
          <Link2 className="size-3.5" />
        </button>
      )}
      {p.onOpenDialog && (
        <button
          type="button"
          tabIndex={-1}
          title={t('data.openEditor')}
          className="pr-1 text-muted-foreground hover:text-foreground"
          onMouseDown={(e) => {
            e.preventDefault();
            done.current = true;
            p.onOpenDialog?.();
          }}
        >
          <Maximize2 className="size-3.5" />
        </button>
      )}
    </div>
  );
}
