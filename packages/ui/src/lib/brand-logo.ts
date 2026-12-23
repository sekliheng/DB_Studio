import mark from '@/assets/brand/treedb-mark.svg';
import full from '@/assets/brand/treedb-logo.svg';
import fullDark from '@/assets/brand/treedb-logo-white.svg';

/**
 * Logo files of the TreeDB brand. The default (web) build resolves this module to
 * brand-logo.none.ts instead (vite.config.ts), so its bundle does not carry them.
 */
export const brandLogoUrls: { mark: string; full: string; fullDark: string } | undefined = {
  mark,
  full,
  fullDark,
};
