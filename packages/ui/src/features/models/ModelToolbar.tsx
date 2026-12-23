import { useTranslation } from 'react-i18next';
import { Database, Download, FileCode2, LayoutGrid, Plus, Save, StickyNote } from 'lucide-react';
import type { DiagramFormat } from '@/components/diagram-export';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function ModelToolbar(p: {
  name: string;
  dirty: boolean;
  saving: boolean;
  logical: boolean;
  onLogical(v: boolean): void;
  onSave(): void;
  onAddTable(): void;
  onAddNote(): void;
  onLayout(): void;
  onExport(f: DiagramFormat): void;
  onForward(): void;
  onSync(): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1">
      <h2 className="mr-2 truncate text-sm font-medium">
        {p.name}
        {p.dirty && (
          <span className="ml-1 text-primary" aria-label={t('designer.unsaved')}>
            ●
          </span>
        )}
      </h2>
      <Button size="sm" variant="ghost" onClick={p.onSave} disabled={!p.dirty || p.saving}>
        <Save /> {t('common.save')}
      </Button>
      <Button size="sm" variant="ghost" onClick={p.onAddTable}>
        <Plus /> {t('model.addTable')}
      </Button>
      <Button size="sm" variant="ghost" onClick={p.onAddNote}>
        <StickyNote /> {t('model.addNote')}
      </Button>
      <Button size="sm" variant="ghost" onClick={p.onLayout}>
        <LayoutGrid /> {t('model.autoLayout')}
      </Button>
      <div
        className="mx-1 flex rounded-md border text-xs"
        role="radiogroup"
        aria-label={t('model.view')}
      >
        {[false, true].map((v) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={p.logical === v}
            className={`px-2 py-1 ${p.logical === v ? 'bg-accent font-medium' : ''}`}
            onClick={() => p.onLogical(v)}
          >
            {t(v ? 'model.logical' : 'model.physical')}
          </button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <Download /> {t('model.export')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(['png', 'svg', 'pdf'] as const).map((f) => (
              <DropdownMenuItem key={f} onSelect={() => p.onExport(f)}>
                {t(`model.exportAs.${f}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="outline" onClick={p.onForward}>
          <FileCode2 /> {t('model.forward')}
        </Button>
        <Button size="sm" variant="outline" onClick={p.onSync}>
          <Database /> {t('model.syncToDb')}
        </Button>
      </div>
    </div>
  );
}
