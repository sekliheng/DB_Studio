import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, type BrowserWindow, type Rectangle } from 'electron';

interface WindowState {
  bounds?: Rectangle;
  maximized?: boolean;
}

/** Remembers the main window's size, position and maximized state between launches. */
export function windowState(userData: string) {
  const file = join(userData, 'window-state.json');
  let state: WindowState = {};
  try {
    state = JSON.parse(readFileSync(file, 'utf8')) as WindowState;
  } catch {
    // first launch or unreadable: use defaults
  }
  // Ignore saved bounds that are no longer on any screen (monitor unplugged).
  const visible =
    state.bounds &&
    screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      const b = state.bounds!;
      return (
        b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y
      );
    });

  return {
    bounds: visible ? state.bounds : { width: 1440, height: 900 },
    maximized: Boolean(state.maximized),
    track(win: BrowserWindow) {
      const save = () => {
        const next: WindowState = {
          maximized: win.isMaximized(),
          bounds: win.isMaximized() ? state.bounds : win.getBounds(),
        };
        state = next;
        try {
          writeFileSync(file, JSON.stringify(next));
        } catch {
          // not fatal
        }
      };
      win.on('resized', save);
      win.on('moved', save);
      win.on('close', save);
    },
  };
}
