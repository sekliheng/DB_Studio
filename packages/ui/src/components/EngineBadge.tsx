import type { Engine } from '@dbstudio/shared';
import { cn } from '@/lib/utils';

/** Neutral engine marker (abbreviation on a color), deliberately not vendor logos. */
const STYLE: Record<Engine, [string, string]> = {
  mysql: ['MY', 'bg-sky-700'],
  mariadb: ['MA', 'bg-amber-700'],
  postgres: ['PG', 'bg-indigo-600'],
  mssql: ['MS', 'bg-rose-600'],
  oracle: ['OR', 'bg-red-700'],
  sqlite: ['SL', 'bg-cyan-700'],
  mongodb: ['MG', 'bg-emerald-700'],
  redis: ['RD', 'bg-orange-700'],
};

export function EngineBadge({
  engine,
  size = 'sm',
  className,
}: {
  engine: Engine;
  size?: 'sm' | 'lg';
  className?: string;
}) {
  const [abbr, bg] = STYLE[engine];
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded font-bold text-white',
        size === 'sm' ? 'size-4 text-[8px]' : 'size-9 text-xs',
        bg,
        className,
      )}
    >
      {abbr}
    </span>
  );
}
