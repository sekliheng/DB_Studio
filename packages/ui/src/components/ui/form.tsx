import * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from './label';

/** Label + control row used by settings dialogs (label column on the left, like desktop tools). */
export function Field({
  label,
  htmlFor,
  hint,
  children,
  className,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('grid grid-cols-[9rem_1fr] items-start gap-3', className)}>
      <Label htmlFor={htmlFor} className="pt-2 text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <div className="min-w-0">
        {children}
        {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'flex min-h-20 w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs placeholder:text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-8 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function Checkbox({
  label,
  className,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: React.ReactNode }) {
  return (
    <label className={cn('inline-flex cursor-default items-center gap-2 text-sm', className)}>
      <input type="checkbox" className="size-3.5 accent-[var(--primary)]" {...props} />
      {label}
    </label>
  );
}
