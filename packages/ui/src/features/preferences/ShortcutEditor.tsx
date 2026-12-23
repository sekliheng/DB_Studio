import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  COMMAND_IDS,
  comboOf,
  commandFor,
  formatCombo,
  isUsableCombo,
  keysFor,
  type CommandId,
} from '@/lib/shortcuts';
import { useSettings } from '@/stores/settings';

/** The shortcut of every command: add a key by pressing it, remove it, or go back to the default. */
export function ShortcutEditor(p: {
  recording: CommandId | null;
  onRecording(id: CommandId | null): void;
}) {
  const { t } = useTranslation();
  const custom = useSettings((s) => s.shortcuts);
  const setShortcut = useSettings((s) => s.setShortcut);
  const [problem, setProblem] = useState('');
  const record = (id: CommandId | null) => {
    setProblem('');
    p.onRecording(id);
  };

  const onKey = (e: React.KeyboardEvent, id: CommandId) => {
    if (p.recording !== id) return;
    // Tab still moves on, for keyboard users.
    if (e.key === 'Tab') return record(null);
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return record(null);
    const combo = comboOf(e);
    if (!combo) return;
    const used = commandFor(combo, custom);
    if (!isUsableCombo(combo)) setProblem(t('shortcuts.needsModifier'));
    else if (used && used !== id)
      setProblem(
        t('shortcuts.used', {
          keys: formatCombo(combo),
          command: t(`shortcuts.commands.${used}`),
        }),
      );
    else {
      if (!used) setShortcut(id, [...keysFor(id, custom), combo]);
      record(null);
    }
  };

  return (
    <div>
      <p role="alert" className="min-h-5 text-xs text-destructive">
        {problem}
      </p>
      <ul className="divide-y">
        {COMMAND_IDS.map((id) => {
          const name = t(`shortcuts.commands.${id}`);
          return (
            <li key={id} className="flex min-h-9 items-center gap-1.5 py-1 text-xs">
              <span className="w-44 shrink-0">{name}</span>
              <span className="flex flex-1 flex-wrap items-center gap-1">
                {keysFor(id, custom).map((k) => (
                  <kbd
                    key={k}
                    className="flex items-center gap-1 rounded border bg-muted px-1.5 py-0.5 font-sans"
                  >
                    {formatCombo(k)}
                    <button
                      type="button"
                      aria-label={t('shortcuts.remove', { keys: formatCombo(k), command: name })}
                      onClick={() =>
                        setShortcut(
                          id,
                          keysFor(id, custom).filter((x) => x !== k),
                        )
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3" />
                    </button>
                  </kbd>
                ))}
              </span>
              {custom[id] && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('shortcuts.reset', { command: name })}
                  onClick={() => setShortcut(id, null)}
                >
                  <RotateCcw />
                </Button>
              )}
              <Button
                size="sm"
                variant={p.recording === id ? 'default' : 'ghost'}
                aria-label={t('shortcuts.addFor', { command: name })}
                onClick={() => record(p.recording === id ? null : id)}
                onKeyDown={(e) => onKey(e, id)}
                onBlur={() => p.recording === id && record(null)}
              >
                {p.recording === id ? (
                  t('shortcuts.press')
                ) : (
                  <>
                    <Plus /> {t('shortcuts.add')}
                  </>
                )}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
