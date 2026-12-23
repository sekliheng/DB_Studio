// Renders resources/brand/treedb-mark.svg into every app icon the installers need, with
// Playwright's Chromium:
//   resources/icon-macos-1024.png  macOS source: the mark at 824 px on a 1024 canvas (Apple grid)
//   resources/icon.icns            macOS (iconutil, so this step runs on macOS only)
//   resources/icon.ico             Windows, 16–256 px PNG entries
//   resources/icon.png             512 px, Linux and fallback
//   resources/icons/NxN.png        Linux icon set (AppImage, .deb)
//   resources/tray-16.png, -32     reserved for a tray icon (the app has none yet)
// Run with `pnpm --filter @treedb/desktop icon` after changing the mark; the outputs are committed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../resources');
const svg = readFileSync(join(dir, 'brand/treedb-mark.svg'), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();

/** PNG of the mark: `size` canvas, mark drawn at `inner` px in the middle. */
async function render(size, inner = size) {
  await page.setViewportSize({ width: size, height: size });
  const pad = (size - inner) / 2;
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{position:absolute;left:${pad}px;top:${pad}px}</style>` +
      svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `),
  );
  return page.screenshot({ omitBackground: true });
}

writeFileSync(join(dir, 'icon-macos-1024.png'), await render(1024, 824));
writeFileSync(join(dir, 'icon.png'), await render(512));
mkdirSync(join(dir, 'icons'), { recursive: true });
for (const s of [16, 32, 48, 64, 128, 256, 512])
  writeFileSync(join(dir, `icons/${s}x${s}.png`), await render(s));
writeFileSync(join(dir, 'tray-16.png'), await render(16));
writeFileSync(join(dir, 'tray-32.png'), await render(32));

// Windows: an ICO is a directory of PNG images (Vista and later read PNG entries).
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = [];
for (const s of icoSizes) pngs.push(await render(s));
const header = Buffer.alloc(6 + 16 * pngs.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);
let offset = header.length;
pngs.forEach((png, i) => {
  const s = icoSizes[i];
  const e = 6 + 16 * i;
  header.writeUInt8(s >= 256 ? 0 : s, e);
  header.writeUInt8(s >= 256 ? 0 : s, e + 1);
  header.writeUInt16LE(1, e + 4); // colour planes
  header.writeUInt16LE(32, e + 6); // bits per pixel
  header.writeUInt32LE(png.length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += png.length;
});
writeFileSync(join(dir, 'icon.ico'), Buffer.concat([header, ...pngs]));

// macOS: iconutil turns an .iconset folder into an .icns.
if (process.platform === 'darwin') {
  const tmp = mkdtempSync(join(tmpdir(), 'treedb-icon-'));
  const set = join(tmp, 'icon.iconset');
  mkdirSync(set);
  for (const s of [16, 32, 128, 256, 512]) {
    writeFileSync(join(set, `icon_${s}x${s}.png`), await render(s, Math.round(s * 0.805)));
    writeFileSync(
      join(set, `icon_${s}x${s}@2x.png`),
      await render(s * 2, Math.round(s * 2 * 0.805)),
    );
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(dir, 'icon.icns')]);
  rmSync(tmp, { recursive: true, force: true });
} else console.warn('icon.icns not rebuilt: iconutil needs macOS');

await browser.close();
console.log('wrote the app icons to resources/');
