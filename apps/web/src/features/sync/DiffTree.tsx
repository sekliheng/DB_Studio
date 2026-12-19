import { useTranslation } from 'react-i18next';
import type { SchemaDiffItem, SchemaDiffStatus } from '@dbstudio/shared';
import { diffKey } from './diff';

const STATUS_ORDER: SchemaDiffStatus[] = ['different', 'sourceOnly', 'targetOnly', 'identical'];

/** Compared objects grouped by status, each differing one with an include checkbox. */
export function DiffTree({
  items,
  excluded,
  onExcluded,
  current,
  onCurrent,
  showIdentical,
}: {
  items: SchemaDiffItem[];
  excluded: Set<string>;
  onExcluded(s: Set<string>): void;
  current?: string;
  onCurrent(key: string): void;
  showIdentical: boolean;
}) {
  const { t } = useTranslation();
  const toggle = (i: SchemaDiffItem, on: boolean) => {
    const next = new Set(excluded);
    if (on) next.delete(diffKey(i));
    else next.add(diffKey(i));
    onExcluded(next);
  };
  const shown = items.filter((i) => showIdentical || i.status !== 'identical');
  const groups = STATUS_ORDER.map((s) => ({
    status: s,
    list: shown.filter((i) => i.status === s),
  })).filter((g) => g.list.length);
  return (
    <div
      className="min-h-0 flex-1 overflow-auto rounded-md border"
      role="tree"
      aria-label={t('sync.differences')}
    >
      {groups.map((g) => (
        <div key={g.status} role="group" aria-label={t(`sync.status.${g.status}`)}>
          <div className="sticky top-0 border-b bg-panel px-2 py-1 text-[11px] font-semibold">
            {t(`sync.status.${g.status}`)} ({g.list.length})
          </div>
          {g.list.map((i) => (
            <div
              key={diffKey(i)}
              role="treeitem"
              aria-selected={current === diffKey(i)}
              data-testid="diff-item"
              className={`flex items-center gap-1.5 px-2 py-0.5 text-xs hover:bg-accent ${
                current === diffKey(i) ? 'bg-accent' : ''
              }`}
              onClick={() => onCurrent(diffKey(i))}
            >
              {i.status !== 'identical' && (
                <input
                  type="checkbox"
                  aria-label={t('sync.include', { name: i.name })}
                  checked={!excluded.has(diffKey(i))}
                  onChange={(e) => toggle(i, e.target.checked)}
                  onClick={(e) => e.stopPropagation()}
                />
              )}
              <span className="text-muted-foreground">{t(`sync.types.${i.type}`)}</span>
              <span className="truncate font-mono">{i.name}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
