import { brand, brandLogo } from '@/lib/brand';
import { useIsDark } from '@/lib/useIsDark';
import { cn } from '@/lib/utils';

/** The default brand's mark: a database cylinder on the primary color. */
function DefaultMark({ size }: { size: number }) {
  return (
    <div
      className="flex items-center justify-center rounded-md bg-primary text-primary-foreground"
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 24 24"
        style={{ width: size * 0.57, height: size * 0.57 }}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        aria-hidden
      >
        <ellipse cx="12" cy="6" rx="7" ry="3" />
        <path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" />
      </svg>
    </div>
  );
}

/**
 * The active brand's logo: `mark` is the icon alone, `full` the icon with the product name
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
  if (!brandLogo) {
    if (variant === 'mark') return <DefaultMark size={size} />;
    return (
      <span className={cn('flex items-center gap-2', className)}>
        <DefaultMark size={size} />
        <span className="text-sm font-semibold">{brand.name}</span>
      </span>
    );
  }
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
