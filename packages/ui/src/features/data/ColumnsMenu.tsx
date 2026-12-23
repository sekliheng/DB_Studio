import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Columns3, Pin, PinOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { layoutColumns, type ColumnLayout } from './view';

interface Props {
  all: string[];
  layout: ColumnLayout;
  onChange(l: ColumnLayout): void;
}

export function ColumnsMenu({ all, layout, onChange }: Props) {
  const { t } = useTranslation();
  const order = layoutColumns(all, { order: layout.order });
  const hidden = new Set(layout.hidden);
  const pinned = new Set(layout.pinned);
  const toggle = (set: Set<string>, name: string) => {
    const next = new Set(set);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    return [...next];
  };
  const moveBy = (name: string, d: number) => {
    const i = order.indexOf(name);
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = order.slice();
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange({ ...layout, order: next });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" title={t('data.columns')}>
          <Columns3 /> {t('data.columns')}
          {hidden.size > 0 && (
            <span className="text-muted-foreground">
              ({all.length - hidden.size}/{all.length})
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[60vh] w-72 overflow-auto">
        <DropdownMenuLabel className="flex items-center gap-2">
          {t('data.columns')}
          <span className="flex-1" />
          <button className="text-xs font-normal text-primary" onClick={() => onChange({})}>
            {t('data.resetColumns')}
          </button>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {order.map((name, i) => (
          <div
            key={name}
            className="group flex items-center gap-1.5 rounded px-2 py-1 text-sm hover:bg-accent"
          >
            <input
              type="checkbox"
              aria-label={t('data.showColumn', { column: name })}
              checked={!hidden.has(name)}
              onChange={() => onChange({ ...layout, hidden: toggle(hidden, name) })}
            />
            <span className={cn('flex-1 truncate', hidden.has(name) && 'text-muted-foreground')}>
              {name}
            </span>
            <button
              title={pinned.has(name) ? t('data.unpin') : t('data.pin')}
              aria-label={pinned.has(name) ? t('data.unpin') : t('data.pin')}
              className={cn(
                'text-muted-foreground hover:text-foreground',
                !pinned.has(name) && 'opacity-0 group-hover:opacity-100',
              )}
              onClick={() => onChange({ ...layout, pinned: toggle(pinned, name) })}
            >
              {pinned.has(name) ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
            </button>
            <button
              aria-label={t('data.moveUp')}
              disabled={i === 0}
              className="text-muted-foreground opacity-0 hover:text-foreground disabled:invisible group-hover:opacity-100"
              onClick={() => moveBy(name, -1)}
            >
              <ArrowUp className="size-3.5" />
            </button>
            <button
              aria-label={t('data.moveDown')}
              disabled={i === order.length - 1}
              className="text-muted-foreground opacity-0 hover:text-foreground disabled:invisible group-hover:opacity-100"
              onClick={() => moveBy(name, 1)}
            >
              <ArrowDown className="size-3.5" />
            </button>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
