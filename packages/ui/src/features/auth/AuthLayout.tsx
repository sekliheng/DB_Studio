import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Database } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { brand, brandLogo } from '@/lib/brand';
import { cn } from '@/lib/utils';

export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        'flex min-h-full items-center justify-center p-6',
        brandLogo ? 'auth-brand-bg' : 'bg-panel',
      )}
    >
      <div className="w-full max-w-sm">
        {brandLogo ? (
          <div className="mb-6 flex flex-col gap-1">
            <Logo variant="full" size={40} />
            <div className="text-xs text-muted-foreground">{t('app.taglineDesktop')}</div>
          </div>
        ) : (
          <div className="mb-6 flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Database className="size-5" />
            </div>
            <div>
              <div className="text-base font-semibold">{brand.name}</div>
              <div className="text-xs text-muted-foreground">{t('app.tagline')}</div>
            </div>
          </div>
        )}
        <div className="rounded-lg border bg-background p-6 shadow-sm">
          <h1 className="text-lg font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {message}
    </div>
  );
}
