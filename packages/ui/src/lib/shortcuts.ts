import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { create } from 'zustand';
import { useSettings } from '@/stores/settings';

/** Commands with a configurable shortcut, and their default keys. */
export const DEFAULT_SHORTCUTS = {
  palette: ['Mod+K'],
  preferences: ['Mod+,'],
  newQuery: ['Alt+Q'],
  // Browsers keep Ctrl+W for themselves, so there is a second key that works in a browser tab.
  closeTab: ['Mod+W', 'Alt+W'],
  nextTab: ['Alt+PageDown'],
  previousTab: ['Alt+PageUp'],
  run: ['F5', 'Mod+Enter'],
  runCurrent: ['Mod+Shift+Enter'],
  stop: ['Mod+.'],
  explain: ['Mod+E'],
  format: ['Mod+Shift+F'],
  save: ['Mod+S'],
} as const satisfies Record<string, readonly string[]>;
export type CommandId = keyof typeof DEFAULT_SHORTCUTS;
export const COMMAND_IDS = Object.keys(DEFAULT_SHORTCUTS) as CommandId[];

type KeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** `Mod+Shift+F` style name of a key press, or null for a modifier alone. Mod is Ctrl or Cmd. */
export function comboOf(e: KeyEvent): string | null {
  if (['Control', 'Meta', 'Alt', 'Shift', 'AltGraph', 'Dead', 'Process'].includes(e.key)) {
    if (e.key !== 'Dead') return null;
  }
  let key = e.key;
  // Alt types special characters on macOS: fall back to the physical key.
  if (e.altKey && !/^[a-z0-9]$/i.test(key)) key = /^(?:Key|Digit)(\w)$/.exec(e.code)?.[1] ?? key;
  if (key === 'Dead') return null;
  if (key === ' ') key = 'Space';
  else if (key === '+') key = 'Plus';
  else if (key.length === 1) key = key.toUpperCase();
  return [(e.ctrlKey || e.metaKey) && 'Mod', e.altKey && 'Alt', e.shiftKey && 'Shift', key]
    .filter(Boolean)
    .join('+');
}

/** Keys that also type text are not allowed as shortcuts. */
export const isUsableCombo = (combo: string) =>
  /^(Mod|Alt)\+/.test(combo) || /^(Shift\+)?F\d{1,2}$/.test(combo);

export type ShortcutMap = Partial<Record<CommandId, string[]>>;

export const keysFor = (id: CommandId, custom: ShortcutMap): readonly string[] =>
  custom[id] ?? DEFAULT_SHORTCUTS[id];

export const commandFor = (combo: string, custom: ShortcutMap): CommandId | undefined =>
  COMMAND_IDS.find((id) => keysFor(id, custom).includes(combo));

/** Whether a key press is the user's shortcut for a command. */
export function isCommand(e: KeyEvent, id: CommandId): boolean {
  const combo = comboOf(e);
  return combo !== null && keysFor(id, useSettings.getState().shortcuts).includes(combo);
}

const isMac = /Mac/.test(navigator.userAgent);
const MAC: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧', Enter: '↩' };

export function formatCombo(combo: string, mac = isMac): string {
  const parts = combo.split('+').map((p) => (mac ? (MAC[p] ?? p) : p === 'Mod' ? 'Ctrl' : p));
  return parts.join(mac ? '' : '+');
}

/** Returns `(id) => "Ctrl+S"`, following the user's settings. */
export function useShortcutText(): (id: CommandId) => string {
  const custom = useSettings((s) => s.shortcuts);
  return (id) =>
    keysFor(id, custom)
      .map((k) => formatCombo(k))
      .join(' / ');
}

export type CommandHandlers = Partial<Record<CommandId, () => void>>;
interface Registration {
  ids: CommandId[];
  run(id: CommandId): void;
  scope?: RefObject<HTMLElement | null>;
}

/** Handlers of the mounted features; the latest one wins. The command palette lists them too. */
export const useCommandRegistry = create<{ list: Registration[] }>()(() => ({ list: [] }));

/**
 * Handles commands while the component is mounted. With `scope`, the shortcuts react only while
 * the focus is inside that element or nowhere.
 */
export function useCommands(
  handlers: CommandHandlers,
  scope?: RefObject<HTMLElement | null>,
): void {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const ids = (Object.keys(handlers) as CommandId[]).filter((id) => handlers[id]).join(' ');
  useEffect(() => {
    const entry: Registration = {
      ids: ids.split(' ') as CommandId[],
      run: (id) => latest.current[id]?.(),
      scope,
    };
    useCommandRegistry.setState((s) => ({ list: [...s.list, entry] }));
    return () => useCommandRegistry.setState((s) => ({ list: s.list.filter((x) => x !== entry) }));
  }, [ids, scope]);
}

export const dialogOpen = () =>
  document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  ) !== null;

/** The one listener that turns key presses into commands. Capture: before Monaco and the grid. */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // AltGr reports Ctrl+Alt but types a character.
      if (e.isComposing || e.getModifierState('AltGraph')) return;
      const combo = comboOf(e);
      const id = combo && commandFor(combo, useSettings.getState().shortcuts);
      if (!id || dialogOpen()) return;
      const target = e.target as Node | null;
      const entry = useCommandRegistry
        .getState()
        .list.findLast(
          (r) =>
            r.ids.includes(id) &&
            (!r.scope || target === document.body || Boolean(r.scope.current?.contains(target))),
        );
      if (!entry) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) entry.run(id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
