import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatMongo, mongoType } from '@dbstudio/shared';
import { cn } from '@/lib/utils';

/** Children rendered at once; more on request, so a huge array does not freeze the page. */
const PAGE = 100;

/** One field of a document with its type; objects and arrays open on click. */
export function DocTree({
  name,
  value,
  depth = 0,
}: {
  name: string;
  value: unknown;
  depth?: number;
}) {
  const { t } = useTranslation();
  const type = mongoType(value);
  const nested = type === 'Object' || type === 'Array';
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const entries = nested ? Object.entries(value as object) : [];
  const summary = nested
    ? t(type === 'Array' ? 'mongo.items' : 'mongo.fields', { count: entries.length })
    : formatMongo(value, 0);
  return (
    <div>
      <div
        className="flex items-start gap-1 rounded py-0.5 pr-2 hover:bg-accent/50"
        style={{ paddingLeft: depth * 16 + 4 }}
      >
        {nested ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={name}
            className="mt-0.5 shrink-0"
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="w-3.5 shrink-0" />
        )}
        <span className="shrink-0 font-medium">{name}</span>
        <span className="shrink-0 text-muted-foreground">:</span>
        <span
          className={cn('min-w-0 flex-1 break-all font-mono', nested && 'text-muted-foreground')}
        >
          {summary.length > 2000 ? `${summary.slice(0, 2000)}…` : summary}
        </span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{type}</span>
      </div>
      {open &&
        entries
          .slice(0, shown)
          .map(([k, v]) => <DocTree key={k} name={k} value={v} depth={depth + 1} />)}
      {open && entries.length > shown && (
        <button
          type="button"
          className="py-0.5 text-primary hover:underline"
          style={{ paddingLeft: depth * 16 + 38 }}
          onClick={() => setShown(shown + PAGE)}
        >
          {t('mongo.showMore', { count: entries.length - shown })}
        </button>
      )}
    </div>
  );
}
