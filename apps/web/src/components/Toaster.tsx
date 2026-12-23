import { CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToasts } from '@/lib/toast';

export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div
      className="pointer-events-none fixed bottom-8 right-4 z-[60] flex flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismiss(t.id)}
          className={cn(
            'pointer-events-auto flex max-w-sm items-center gap-2 rounded-md border bg-popover px-3 py-2 text-left text-sm shadow-lg',
            t.tone === 'error' && 'border-destructive/50',
          )}
        >
          {t.tone === 'success' ? (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
          ) : t.tone === 'info' ? (
            <Info className="size-4 shrink-0 text-primary" />
          ) : (
            <XCircle className="size-4 shrink-0 text-destructive" />
          )}
          {t.message}
        </button>
      ))}
    </div>
  );
}
