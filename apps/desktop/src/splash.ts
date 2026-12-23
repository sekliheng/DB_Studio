import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow, nativeTheme } from 'electron';

/** Small frameless window with the logo while the bundled server starts. */
export function showSplash(appRoot: string): BrowserWindow | null {
  let mark: string;
  try {
    mark = readFileSync(join(appRoot, 'assets/treedb-mark.svg'), 'utf8');
  } catch {
    return null;
  }
  const dark = nativeTheme.shouldUseDarkColors;
  const bg = dark ? '#09090b' : '#ffffff';
  const fg = dark ? '#fafafa' : '#18181b';
  const muted = dark ? '#a1a1aa' : '#71717a';
  const accent = dark ? '#f87171' : '#dc2626';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>TreeDB</title>
<style>html,body{margin:0;height:100%;background:${bg};color:${fg};font:13px -apple-system,'Segoe UI',system-ui,sans-serif;-webkit-user-select:none;-webkit-app-region:drag}
main{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.mark svg{width:88px;height:88px}h1{margin:0;font-size:22px;font-weight:600;letter-spacing:-.01em}
p{margin:0;color:${muted}}.bar{width:120px;height:3px;border-radius:2px;background:${dark ? '#27272a' : '#f4f4f5'};overflow:hidden}
.bar i{display:block;width:40%;height:100%;background:${accent};animation:s 1.1s ease-in-out infinite}
@keyframes s{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}</style></head>
<body><main><div class="mark">${mark}</div><h1>TreeDB</h1><p>Starting…</p><div class="bar"><i></i></div></main></body></html>`;
  const win = new BrowserWindow({
    width: 360,
    height: 300,
    frame: false,
    resizable: false,
    movable: true,
    show: false,
    center: true,
    title: 'TreeDB',
    backgroundColor: bg,
    skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  win.once('ready-to-show', () => win.show());
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  return win;
}
