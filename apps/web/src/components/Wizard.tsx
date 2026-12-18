import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export interface WizardStep {
  key: string;
  title: string;
  content: ReactNode;
  /** False disables Next (the step is incomplete). */
  valid?: boolean;
  /** Steps that do not apply (e.g. mapping for SQL scripts) are left out of the list. */
  hidden?: boolean;
}

export interface WizardProps {
  title: string;
  steps: WizardStep[];
  /** Label of the last step's button (e.g. "Start"). */
  finishLabel: string;
  finishVariant?: 'default' | 'destructive';
  pending?: boolean;
  /** Extra buttons on the left of the footer (e.g. Save profile). */
  footerExtra?: ReactNode;
  /** After finishing, a final view (job progress) replaces the steps. */
  done?: ReactNode;
  onFinish(): void;
  onStepChange?(key: string): void;
  onClose(): void;
}

/** Multi-step dialog with a step list, Back/Next and a final action; shared by every wizard. */
export function Wizard(p: WizardProps) {
  const { t } = useTranslation();
  const steps = p.steps.filter((s) => !s.hidden);
  const [index, setIndex] = useState(0);
  const i = Math.min(index, steps.length - 1);
  const step = steps[i]!;
  const last = i === steps.length - 1;
  const go = (n: number) => {
    setIndex(n);
    p.onStepChange?.(steps[n]!.key);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent title={p.title} className="h-[min(44rem,90vh)] max-w-5xl">
        {p.done ? (
          <>
            <DialogBody>{p.done}</DialogBody>
            <DialogFooter>
              <Button onClick={p.onClose}>{t('common.close')}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex min-h-0 flex-1">
              <ol
                className="w-48 shrink-0 space-y-0.5 border-r bg-panel p-2"
                aria-label={t('wizard.steps')}
              >
                {steps.map((s, n) => (
                  <li key={s.key}>
                    <button
                      type="button"
                      disabled={n > i && !steps.slice(i, n).every((x) => x.valid !== false)}
                      onClick={() => go(n)}
                      aria-current={n === i ? 'step' : undefined}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs disabled:opacity-50',
                        n === i ? 'bg-accent font-medium' : 'hover:bg-accent/60',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]',
                          n < i && 'border-primary bg-primary text-primary-foreground',
                          n === i && 'border-primary text-primary',
                        )}
                      >
                        {n < i ? <Check className="size-3" /> : n + 1}
                      </span>
                      {s.title}
                    </button>
                  </li>
                ))}
              </ol>
              <DialogBody className="flex min-w-0 flex-col" data-testid={`wizard-step-${step.key}`}>
                <h3 className="mb-3 text-sm font-semibold">{step.title}</h3>
                <div className="min-h-0 flex-1">{step.content}</div>
              </DialogBody>
            </div>
            <DialogFooter className="justify-between">
              <div className="flex items-center gap-2">{p.footerExtra}</div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={p.onClose}>
                  {t('common.cancel')}
                </Button>
                <Button variant="outline" disabled={i === 0} onClick={() => go(i - 1)}>
                  {t('wizard.back')}
                </Button>
                {last ? (
                  <Button
                    variant={p.finishVariant ?? 'default'}
                    disabled={step.valid === false || p.pending}
                    onClick={p.onFinish}
                  >
                    {p.finishLabel}
                  </Button>
                ) : (
                  <Button disabled={step.valid === false} onClick={() => go(i + 1)}>
                    {t('wizard.next')}
                  </Button>
                )}
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
