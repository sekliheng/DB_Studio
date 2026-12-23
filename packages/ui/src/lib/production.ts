/**
 * Production connection markers: amber diagonal stripes with a "PRODUCTION" label, because the
 * brand color is red and plain red means "brand", not "danger".
 */

/** CSS background for the navigator's left color band. */
export const productionBand = 'repeating-linear-gradient(-45deg, #f59e0b 0 4px, #d97706 4px 8px)';

/** Classes for the "this is a production connection" note in the info pane. */
export const productionNoteClass =
  'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300';
