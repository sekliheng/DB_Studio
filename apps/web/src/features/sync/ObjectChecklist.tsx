import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SYNC_OBJECT_TYPES, type SyncObjectRef, type SyncObjectType } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const keyOf = (o: SyncObjectRef) => `${o.type}\u0000${o.name}`;

/** Checkbox list of schema objects grouped by type, with a filter and select all / none. */
export function ObjectChecklist({
  objects,
  selected,
  onChange,
  loading,
}: {
  objects: SyncObjectRef[];
  selected: SyncObjectRef[];
  onChange(v: SyncObjectRef[]): void;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const chosen = useMemo(() => new Set(selected.map(keyOf)), [selected]);
  const shown = objects.filter((o) => o.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (o: SyncObjectRef, on: boolean) =>
    onChange(on ? [...selected, o] : selected.filter((x) => keyOf(x) !== keyOf(o)));
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t('sync.filterObjects')}
          aria-label={t('sync.filterObjects')}
          className="h-7 max-w-xs text-xs"
        />
        <Button size="sm" variant="ghost" onClick={() => onChange(objects)}>
          {t('jobs.selectAll')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onChange([])}>
          {t('jobs.selectNone')}
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          {t('jobs.selectedCount', { count: selected.length })}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border">
        {loading && <p className="p-2 text-xs text-muted-foreground">{t('common.loading')}</p>}
        {SYNC_OBJECT_TYPES.map((type: SyncObjectType) => {
          const list = shown.filter((o) => o.type === type);
          if (!list.length) return null;
          return (
            <div key={type} role="group" aria-label={t(`sync.typesPlural.${type}`)}>
              <div className="sticky top-0 border-b bg-panel px-2 py-1 text-[11px] font-semibold">
                {t(`sync.typesPlural.${type}`)} ({list.length})
              </div>
              {list.map((o) => (
                <label
                  key={keyOf(o)}
                  className="flex items-center gap-2 px-2 py-0.5 text-xs hover:bg-accent"
                >
                  <input
                    type="checkbox"
                    checked={chosen.has(keyOf(o))}
                    onChange={(e) => toggle(o, e.target.checked)}
                  />
                  <span className="font-mono">{o.name}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
