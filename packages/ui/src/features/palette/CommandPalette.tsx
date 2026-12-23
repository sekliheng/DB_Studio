import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as D from '@radix-ui/react-dialog';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { rank } from './rank';
import { usePaletteItems, type PaletteItem } from './usePaletteItems';

/** Ctrl/Cmd+K: find and run a command, or jump to a tab, connection, table or saved query. */
export default function CommandPalette({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const items = usePaletteItems();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const found = rank(items, query);
  const active = Math.min(index, found.length - 1);
  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [active, query]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    // After the dialog has given the focus back, so the command can move it.
    setTimeout(() => item.run(), 0);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      const next = active + step;
      const last = found.length - 1;
      // Single steps wrap around.
      setIndex(
        Math.abs(step) === 1 && (next < 0 || next > last)
          ? next < 0
            ? last
            : 0
          : Math.max(0, Math.min(last, next)),
      );
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      choose(found[active]);
    }
  };

  return (
    <D.Root open onOpenChange={(open) => !open && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <D.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[12vh] z-50 flex max-h-[60vh] w-full max-w-xl -translate-x-1/2 flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl"
          data-testid="palette"
        >
          <D.Title className="sr-only">{t('palette.title')}</D.Title>
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls="palette-list"
              aria-activedescendant={found[active] ? `palette-${active}` : undefined}
              aria-label={t('palette.placeholder')}
              placeholder={t('palette.placeholder')}
              className="h-11 flex-1 bg-transparent text-sm outline-none focus-visible:outline-none"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setIndex(0);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
          <div
            ref={listRef}
            id="palette-list"
            role="listbox"
            aria-label={t('palette.results')}
            className="min-h-0 flex-1 overflow-auto p-1"
          >
            {found.map((item, i) => (
              <div
                key={item.id}
                id={`palette-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => i !== active && setIndex(i)}
                onClick={() => choose(item)}
                className={cn(
                  'flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-sm',
                  i === active && 'bg-accent text-accent-foreground',
                )}
              >
                <span className="truncate">{item.label}</span>
                {item.detail && (
                  <span
                    className={cn(
                      'min-w-0 truncate text-xs',
                      i !== active && 'text-muted-foreground',
                    )}
                  >
                    {item.detail}
                  </span>
                )}
                <span
                  className={cn(
                    'ml-auto shrink-0 text-xs',
                    i !== active && 'text-muted-foreground',
                  )}
                >
                  {item.keys || t(`palette.groups.${item.group}`)}
                </span>
              </div>
            ))}
          </div>
          {!found.length && (
            <p role="status" className="px-3 pb-4 pt-2 text-sm text-muted-foreground">
              {t('palette.empty')}
            </p>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
