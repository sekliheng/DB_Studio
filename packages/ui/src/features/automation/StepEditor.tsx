import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { AutomationStep } from '@dbstudio/shared';
import type { Dialect } from '@dbstudio/sql-tools';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/form';
import { useConnections } from '@/features/connections/api';
import { useProfiles } from '@/features/jobs/api';
import { EndpointPicker } from '@/features/jobs/EndpointPicker';

const SqlEditor = lazy(() =>
  import('@/components/SqlEditor').then((m) => ({ default: m.SqlEditor })),
);

/** One step: a SQL script on a connection, or a saved wizard profile. */
export function StepEditor({
  step,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  step: AutomationStep;
  index: number;
  count: number;
  onChange(s: AutomationStep): void;
  onMove(delta: number): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const profiles = useProfiles();
  const conns = useConnections();
  const engine =
    step.type === 'sql'
      ? conns.data?.connections.find((c) => c.id === step.connectionId)?.engine
      : undefined;
  return (
    <section
      className="space-y-2 rounded-md border p-2"
      aria-label={t('automation.stepN', { n: index + 1 })}
      data-testid="automation-step"
    >
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold">{index + 1}.</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
          {t(`automation.stepType.${step.type}`)}
        </span>
        <Input
          aria-label={t('automation.stepName')}
          placeholder={t('automation.stepName')}
          className="h-7 flex-1 text-xs"
          value={step.name ?? ''}
          onChange={(e) => onChange({ ...step, name: e.target.value || undefined })}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('automation.moveUp')}
          disabled={index === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('automation.moveDown')}
          disabled={index === count - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('automation.removeStep')}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </div>
      {step.type === 'sql' ? (
        <>
          <div className="max-w-md">
            <EndpointPicker
              idPrefix={`step-${index}`}
              value={{ connectionId: step.connectionId || undefined, database: step.database }}
              onChange={(v) =>
                onChange({ ...step, connectionId: v.connectionId ?? '', database: v.database })
              }
            />
          </div>
          <div className="h-36 overflow-hidden rounded border">
            <Suspense fallback={null}>
              <SqlEditor
                value={step.sql}
                dialect={(engine ?? 'postgres') as Dialect}
                aria-label={t('automation.stepSql', { n: index + 1 })}
                onChange={(sql) => onChange({ ...step, sql })}
              />
            </Suspense>
          </div>
        </>
      ) : (
        <Select
          aria-label={t('automation.profile')}
          className="h-8 max-w-md"
          value={step.profileId}
          onChange={(e) => onChange({ ...step, profileId: e.target.value })}
        >
          <option value="">{t('automation.chooseProfile')}</option>
          {(profiles.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({t(`automation.profileKind.${p.kind}`, { defaultValue: p.kind })})
            </option>
          ))}
        </Select>
      )}
    </section>
  );
}
