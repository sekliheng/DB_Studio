/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:4000';

/**
 * Brand switch for index.html. VITE_BRAND=treedb (set only by the desktop build) gives the page
 * the TreeDB title, favicon and the `brand-treedb` class that turns on its theme. Without it the
 * page is left exactly as written (the web brand).
 */
function brandHtml(brandId: string | undefined): Plugin {
  const treedb = brandId === 'treedb';
  return {
    name: 'brand-html',
    transformIndexHtml(html) {
      if (!treedb) return html;
      return html
        .replace('<html lang="en">', '<html lang="en" class="brand-treedb">')
        .replace(/<title>[^<]*<\/title>/, '<title>TreeDB</title>')
        .replace('href="/favicon.svg"', 'href="/brand-favicon.svg"');
    },
    generateBundle() {
      if (!treedb) return;
      this.emitFile({
        type: 'asset',
        fileName: 'brand-favicon.svg',
        source: readFileSync(new URL('./src/assets/brand/treedb-mark.svg', import.meta.url)),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const brand = process.env.VITE_BRAND ?? loadEnv(mode, process.cwd(), 'VITE_').VITE_BRAND;
  return {
    plugins: [react(), tailwindcss(), brandHtml(brand)],
    resolve: {
      alias: [
        // Only the TreeDB build bundles the TreeDB logo files.
        ...(brand === 'treedb'
          ? []
          : [
              {
                find: '@/lib/brand-logo',
                replacement: fileURLToPath(
                  new URL('./src/lib/brand-logo.none.ts', import.meta.url),
                ),
              },
            ]),
        { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      ],
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        '/ws': { target: apiTarget.replace(/^http/, 'ws'), ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
