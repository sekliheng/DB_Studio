import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileCode2, ListChecks } from 'lucide-react';
import {
  ERROR_CODES,
  saveAutomationSchema,
  type Automation,
  type AutomationCheck,
  type AutomationStep,
  type NotifyWhen,
  type SaveAutomationInput,
} from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorBox } from '@/components/ErrorBox';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { ApiRequestError } from '@/lib/api';
import { useSaveAutomation } from './api';
import { SchedulePicker } from './SchedulePicker';
import { StepEditor } from './StepEditor';

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function initial(a?: Automation): SaveAutomationInput {
  if (a) {
    const { name, description, steps, continueOnError, schedule, enabled, notify } = a;
    return { name, description, steps, continueOnError, schedule, enabled, notify };
  }
  return {
    name: '',
    steps: [],
    continueOnError: false,
    schedule: null,
    enabled: true,
    notify: { when: 'failure', emails: [] },
  };
}

/** Create or edit an automation: steps, schedule, notifications. */
export function AutomationDialog({
  automation,
  onClose,
}: {
  automation?: Automation;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [v, setV] = useState<SaveAutomationInput>(() => initial(automation));
  const [emails, setEmails] = useState((v.notify?.emails ?? []).join(', '));
  const [check, setCheck] = useState<AutomationCheck>();
  const save = useSaveAutomation();
  const steps = v.steps;
  const setSteps = (s: AutomationStep[]) => setV({ ...v, steps: s });
  const body: SaveAutomationInput = {
    ...v,
    notify: {
      ...v.notify,
      emails: emails
        .split(/[,;\s]+/)
        .map((e) => e.trim())
        .filter(Boolean),
    },
  };
  const parsed = saveAutomationSchema.safeParse(body);
  const submit = (confirm: boolean) =>
    save.mutate(
      { id: automation?.id, body: { ...body, confirm } },
      {
        onSuccess: onClose,
        onError: (err) => {
          if (err instanceof ApiRequestError && err.code === ERROR_CODES.CONFIRMATION_REQUIRED)
            setCheck(err.body.details as AutomationCheck);
        },
      },
    );
  const risky = check?.confirm ?? [];

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent
          title={
            automation
              ? t('automation.editTitle', { name: automation.name })
              : t('automation.newTitle')
          }
          className="h-[min(48rem,92vh)] max-w-4xl"
        >
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (parsed.success) submit(false);
            }}
          >
            <DialogBody className="min-h-0 flex-1 space-y-4 overflow-auto">
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('automation.name')} htmlFor="auto-name">
                  <Input
                    id="auto-name"
                    value={v.name}
                    onChange={(e) => setV({ ...v, name: e.target.value })}
                  />
                </Field>
                <Field label={t('automation.description')} htmlFor="auto-desc">
                  <Input
                    id="auto-desc"
                    value={v.description ?? ''}
                    onChange={(e) => setV({ ...v, description: e.target.value || undefined })}
                  />
                </Field>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{t('automation.steps')}</legend>
                {!steps.length && (
                  <p className="text-xs text-muted-foreground">{t('automation.noSteps')}</p>
                )}
                {steps.map((s, i) => (
                  <StepEditor
                    key={i}
                    step={s}
                    index={i}
                    count={steps.length}
                    onChange={(n) => setSteps(steps.map((x, j) => (j === i ? n : x)))}
                    onRemove={() => setSteps(steps.filter((_, j) => j !== i))}
                    onMove={(d) => {
                      const next = [...steps];
                      [next[i], next[i + d]] = [next[i + d]!, next[i]!];
                      setSteps(next);
                    }}
                  />
                ))}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSteps([...steps, { type: 'sql', connectionId: '', sql: '' }])}
                  >
                    <FileCode2 /> {t('automation.addSql')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSteps([...steps, { type: 'profile', profileId: '' }])}
                  >
                    <ListChecks /> {t('automation.addProfile')}
                  </Button>
                </div>
                <Checkbox
                  label={t('automation.continueOnError')}
                  checked={v.continueOnError ?? false}
                  onChange={(e) => setV({ ...v, continueOnError: e.target.checked })}
                />
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{t('automation.scheduleTitle')}</legend>
                <div className="flex gap-4 text-sm">
                  <label className="flex items-center gap-1">
                    <input
                      type="radio"
                      name="auto-sched"
                      checked={!v.schedule}
                      onChange={() => setV({ ...v, schedule: null })}
                    />
                    {t('automation.manual')}
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="radio"
                      name="auto-sched"
                      checked={Boolean(v.schedule)}
                      onChange={() =>
                        setV({ ...v, schedule: { cron: '0 2 * * *', timezone: browserZone() } })
                      }
                    />
                    {t('automation.scheduled')}
                  </label>
                  <Checkbox
                    label={t('automation.enabled')}
                    checked={v.enabled ?? true}
                    onChange={(e) => setV({ ...v, enabled: e.target.checked })}
                  />
                </div>
                {v.schedule && (
                  <SchedulePicker
                    cron={v.schedule.cron}
                    timezone={v.schedule.timezone}
                    onChange={(cron, timezone) => setV({ ...v, schedule: { cron, timezone } })}
                  />
                )}
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{t('automation.notifyTitle')}</legend>
                <div className="grid grid-cols-[12rem_1fr] items-center gap-2 text-sm">
                  <span>{t('automation.notifyWhen')}</span>
                  <Select
                    aria-label={t('automation.notifyWhen')}
                    className="h-8 w-48"
                    value={v.notify?.when ?? 'failure'}
                    onChange={(e) =>
                      setV({ ...v, notify: { ...v.notify, when: e.target.value as NotifyWhen } })
                    }
                  >
                    {(['never', 'failure', 'success', 'always'] as const).map((w) => (
                      <option key={w} value={w}>
                        {t(`automation.when.${w}`)}
                      </option>
                    ))}
                  </Select>
                  <label htmlFor="auto-emails">{t('automation.emails')}</label>
                  <Input
                    id="auto-emails"
                    placeholder="ops@example.com, dba@example.com"
                    value={emails}
                    onChange={(e) => setEmails(e.target.value)}
                  />
                  <label htmlFor="auto-hook">{t('automation.webhook')}</label>
                  <Input
                    id="auto-hook"
                    placeholder="https://hooks.example.com/…"
                    value={v.notify?.webhookUrl ?? ''}
                    onChange={(e) =>
                      setV({
                        ...v,
                        notify: { ...v.notify, webhookUrl: e.target.value.trim() || undefined },
                      })
                    }
                  />
                </div>
              </fieldset>
              {!parsed.success && v.name && steps.length > 0 && (
                <ErrorBox error={new Error(parsed.error.issues[0]?.message)} />
              )}
              <ErrorBox
                error={
                  save.error instanceof ApiRequestError &&
                  save.error.code === ERROR_CODES.CONFIRMATION_REQUIRED
                    ? null
                    : save.error
                }
              />
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={!parsed.success || save.isPending}>
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {risky.length > 0 && (
        <SqlPreviewDialog
          title={t('automation.confirmTitle')}
          description={t('automation.confirmHint')}
          warnings={risky.map((r) =>
            t('automation.riskyStep', {
              n: r.step,
              reasons: r.reasons
                .map((x) => t(`automation.reason.${x}`, { defaultValue: x }))
                .join(', '),
            }),
          )}
          statements={risky.flatMap((r) => {
            const s = steps[r.step - 1];
            return s?.type === 'sql'
              ? [s.sql]
              : [`-- ${t('automation.stepN', { n: r.step })}: ${t('automation.stepType.profile')}`];
          })}
          confirmLabel={t('automation.confirmSave')}
          destructive
          pending={save.isPending}
          onClose={() => setCheck(undefined)}
          onConfirm={() => {
            setCheck(undefined);
            submit(true);
          }}
        />
      )}
    </>
  );
}
