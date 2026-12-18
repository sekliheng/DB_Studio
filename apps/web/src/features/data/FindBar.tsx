import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { FindOptions } from './find';

interface Props {
  options: FindOptions;
  replacement: string;
  current: number;
  total: number;
  canReplace: boolean;
  onChange(o: FindOptions): void;
  onReplacementChange(s: string): void;
  onNext(dir: 1 | -1): void;
  onReplace(): void;
  onReplaceAll(): void;
  onClose(): void;
}

/** Find & replace over the loaded rows. */
export function FindBar(p: Props) {
  const { t } = useTranslation();
  return (
    <div
      className="flex flex-wrap items-center gap-1 border-b bg-panel/60 px-2 py-1 text-xs"
      role="search"
    >
      <Input
        autoFocus
        aria-label={t('data.find')}
        placeholder={t('data.find')}
        value={p.options.text}
        onChange={(e) => p.onChange({ ...p.options, text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter') p.onNext(e.shiftKey ? -1 : 1);
          if (e.key === 'Escape') p.onClose();
        }}
        className="h-7 w-48 text-xs"
      />
      <span className="w-16 tabular-nums text-muted-foreground" data-testid="find-count">
        {p.options.text
          ? t('data.matchCount', { n: p.total ? p.current + 1 : 0, total: p.total })
          : ''}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t('data.findPrev')}
        onClick={() => p.onNext(-1)}
        disabled={!p.total}
      >
        <ChevronUp />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t('data.findNext')}
        onClick={() => p.onNext(1)}
        disabled={!p.total}
      >
        <ChevronDown />
      </Button>
      <label className="flex items-center gap-1 px-1">
        <input
          type="checkbox"
          checked={p.options.matchCase}
          onChange={(e) => p.onChange({ ...p.options, matchCase: e.target.checked })}
        />
        {t('data.matchCase')}
      </label>
      {p.canReplace && (
        <>
          <Input
            aria-label={t('data.replaceWith')}
            placeholder={t('data.replaceWith')}
            value={p.replacement}
            onChange={(e) => p.onReplacementChange(e.target.value)}
            className="h-7 w-48 text-xs"
          />
          <Button size="sm" variant="ghost" onClick={p.onReplace} disabled={!p.total}>
            {t('data.replace')}
          </Button>
          <Button size="sm" variant="ghost" onClick={p.onReplaceAll} disabled={!p.total}>
            {t('data.replaceAll')}
          </Button>
        </>
      )}
      <span className="flex-1" />
      <Button size="icon-sm" variant="ghost" aria-label={t('common.close')} onClick={p.onClose}>
        <X />
      </Button>
    </div>
  );
}
