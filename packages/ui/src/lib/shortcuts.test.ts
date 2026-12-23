import { describe, expect, it } from 'vitest';
import { comboOf, commandFor, formatCombo, isUsableCombo } from './shortcuts';

const press = (
  key: string,
  mods: Partial<Record<'ctrl' | 'meta' | 'alt' | 'shift', true>>,
  code = '',
) =>
  comboOf({
    key,
    code,
    ctrlKey: Boolean(mods.ctrl),
    metaKey: Boolean(mods.meta),
    altKey: Boolean(mods.alt),
    shiftKey: Boolean(mods.shift),
  });

describe('shortcuts', () => {
  it('names key presses, with Ctrl and Cmd alike', () => {
    expect(press('k', { ctrl: true })).toBe('Mod+K');
    expect(press('F', { meta: true, shift: true })).toBe('Mod+Shift+F');
    expect(press('F5', {})).toBe('F5');
    expect(press('Shift', { shift: true })).toBeNull();
  });

  it('uses the physical key when Alt types a character', () => {
    expect(press('∑', { alt: true }, 'KeyW')).toBe('Alt+W');
    expect(press('Dead', { alt: true }, 'KeyN')).toBe('Alt+N');
    expect(press('Dead', {}, 'BracketLeft')).toBeNull();
  });

  it('rejects keys that type text', () => {
    expect(isUsableCombo('A')).toBe(false);
    expect(isUsableCombo('Shift+A')).toBe(false);
    expect(isUsableCombo('Enter')).toBe(false);
    expect(isUsableCombo('F9')).toBe(true);
    expect(isUsableCombo('Alt+A')).toBe(true);
  });

  it("prefers the user's keys over the defaults", () => {
    expect(commandFor('Mod+S', {})).toBe('save');
    expect(commandFor('Mod+S', { save: ['F9'] })).toBeUndefined();
    expect(commandFor('F9', { save: ['F9'] })).toBe('save');
  });

  it('formats keys for each platform', () => {
    expect(formatCombo('Mod+Shift+F', false)).toBe('Ctrl+Shift+F');
    expect(formatCombo('Mod+Shift+F', true)).toBe('⌘⇧F');
  });
});
