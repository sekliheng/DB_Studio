/**
 * The TreeDB brand. Names here are proper nouns, not translated text. Colors are the brand palette;
 * the CSS theme in packages/ui/src/index.css uses the same values.
 */

/** TreeDB red, from very light to very dark. 600 is the primary color in light mode. */
export const TREEDB_RED = {
  50: '#FEF2F2',
  100: '#FEE2E2',
  200: '#FECACA',
  300: '#FCA5A5',
  400: '#F87171',
  500: '#EF4444',
  600: '#DC2626',
  700: '#B91C1C',
  800: '#991B1B',
  900: '#7F1D1D',
  950: '#450A0A',
} as const;

export interface Brand {
  name: string;
  filePrefix: string;
  editorTheme: { light: string; dark: string };
  chartPalette: { light: string[]; dark: string[] };
  windowBackground: { light: string; dark: string };
}

export const BRAND: Brand = {
  /** Product name (window title, About box, running text). */
  name: 'TreeDB',
  /** Prefix for files the app saves (connection exports…). */
  filePrefix: 'treedb',
  /** Monaco editor themes (light, dark), defined in packages/ui/src/lib/monaco.ts. */
  editorTheme: { light: 'treedb-light', dark: 'treedb-dark' },
  /** Chart series: brand red, then slate, amber, teal, violet, zinc, sky, pink (not all red). */
  chartPalette: {
    light: ['#DC2626', '#475569', '#D97706', '#0D9488', '#7C3AED', '#71717A', '#0284C7', '#DB2777'],
    dark: ['#F87171', '#94A3B8', '#FBBF24', '#2DD4BF', '#A78BFA', '#A1A1AA', '#38BDF8', '#F472B6'],
  },
  /** Window background before the page paints (no white flash in dark mode). */
  windowBackground: { light: '#ffffff', dark: '#09090b' },
};
