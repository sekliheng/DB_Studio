/**
 * Product brands. The web deployment keeps the `default` brand; the desktop app is built with
 * `VITE_BRAND=treedb` (see apps/desktop/scripts/bundle.mjs). Names here are proper nouns, not
 * translated text. Colors are the brand palette; the CSS theme in packages/ui/src/index.css uses the
 * same values under `.brand-treedb`.
 */
export type BrandId = 'default' | 'treedb';

export interface Brand {
  id: BrandId;
  /** Full product name (window title, sign-in screen). */
  name: string;
  /** Name in running text ("Restart TreeDB…"). */
  shortName: string;
  /** Name shown by the desktop app. */
  desktopName: string;
  /** Prefix for files the app downloads (connection exports…). */
  filePrefix: string;
  /** Logo files under packages/ui/src/assets/brand, or undefined for the built-in mark. */
  logo?: { mark: string; full: string; fullDark: string };
  /** How production connections are marked: a red band, or an amber striped band. */
  productionMarker: 'red' | 'amberStripes';
  /** Monaco editor themes (light, dark); the built-in vs / vs-dark for the default brand. */
  editorTheme: { light: string; dark: string };
  /** First chart series color, then distinct colors; undefined keeps the default palette. */
  chartPalette?: { light: string[]; dark: string[] };
  /** Desktop window background before the page paints (no white flash in dark mode). */
  windowBackground: { light: string; dark: string };
}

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

export const BRANDS: Record<BrandId, Brand> = {
  default: {
    id: 'default',
    name: 'DBStudio Web',
    shortName: 'DBStudio',
    desktopName: 'DBStudio',
    filePrefix: 'dbstudio',
    productionMarker: 'red',
    editorTheme: { light: 'vs', dark: 'vs-dark' },
    windowBackground: { light: '#ffffff', dark: '#1a1c1f' },
  },
  treedb: {
    id: 'treedb',
    name: 'TreeDB',
    shortName: 'TreeDB',
    desktopName: 'TreeDB',
    filePrefix: 'treedb',
    logo: {
      mark: 'treedb-mark.svg',
      full: 'treedb-logo.svg',
      fullDark: 'treedb-logo-white.svg',
    },
    productionMarker: 'amberStripes',
    editorTheme: { light: 'treedb-light', dark: 'treedb-dark' },
    chartPalette: {
      // brand red, then slate, amber, teal, violet, zinc, sky, pink: not all red.
      light: [
        '#DC2626',
        '#475569',
        '#D97706',
        '#0D9488',
        '#7C3AED',
        '#71717A',
        '#0284C7',
        '#DB2777',
      ],
      dark: [
        '#F87171',
        '#94A3B8',
        '#FBBF24',
        '#2DD4BF',
        '#A78BFA',
        '#A1A1AA',
        '#38BDF8',
        '#F472B6',
      ],
    },
    windowBackground: { light: '#ffffff', dark: '#09090b' },
  },
};

/** The brand for a build variable value; anything unknown is the default brand. */
export function brandFor(id: string | undefined): Brand {
  return id === 'treedb' ? BRANDS.treedb : BRANDS.default;
}
