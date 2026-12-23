import { brandFor } from '@dbstudio/shared';
import { brandLogoUrls } from '@/lib/brand-logo';

/** The brand this bundle was built for (`VITE_BRAND`, set only by the desktop build). */
export const brand = brandFor(import.meta.env.VITE_BRAND);

/** Logo image URLs of the active brand; undefined for the default brand's built-in mark. */
export const brandLogo = brandLogoUrls;
