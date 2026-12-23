import { brand } from '@/lib/brand';

/**
 * Production connection markers. The default brand uses red; TreeDB, whose brand color is red,
 * uses amber diagonal stripes with a "PRODUCTION" label so red keeps meaning "brand".
 */
export const showProductionStripes = brand.productionMarker === 'amberStripes';

const STRIPES = 'repeating-linear-gradient(-45deg, #f59e0b 0 4px, #d97706 4px 8px)';

/** CSS background for the navigator's left color band. */
export const productionBand = showProductionStripes ? STRIPES : '#dc2626';

/** Classes for the "this is a production connection" note in the info pane. */
export const productionNoteClass = showProductionStripes
  ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300'
  : 'border-red-600/40 bg-red-600/10 text-red-700 dark:text-red-400';
