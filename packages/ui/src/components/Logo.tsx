import { brand, brandLogo } from '@/lib/brand';
import { useIsDark } from '@/lib/useIsDark';
import { cn } from '@/lib/utils';

/**
 * The TreeDB logo: `mark` is the icon alone, `full` the icon with the product name
 * (the white-text file in dark mode). `size` is the height in pixels.
 */
export function Logo({
  variant = 'mark',
  size = 28,
  className,
}: {
  variant?: 'mark' | 'full';
  size?: number;
  className?: string;
}) {
  const dark = useIsDark();
  if (variant === 'mark')
    return (
      <img
        src={brandLogo.mark}
        alt=""
        width={size}
        height={size}
        className={cn('shrink-0', className)}
        draggable={false}
      />
    );
  return (
    <img
      src={dark ? brandLogo.fullDark : brandLogo.full}
      alt={brand.name}
      height={size}
      style={{ height: size, width: 'auto' }}
      className={cn('shrink-0', className)}
      draggable={false}
    />
  );
}
