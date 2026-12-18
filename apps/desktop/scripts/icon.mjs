// Renders resources/icon.svg to resources/icon.png (1024×1024) with Playwright's Chromium.
// electron-builder derives the macOS .icns and Windows .ico from the PNG.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../resources');
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(
  `<style>html,body{margin:0;background:transparent}</style>${svg.replace('<svg ', '<svg width="1024" height="1024" ')}`,
);
await page.screenshot({ path: join(dir, 'icon.png'), omitBackground: true });
await browser.close();
console.log('wrote resources/icon.png');
