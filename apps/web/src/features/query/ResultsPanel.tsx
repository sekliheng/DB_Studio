import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  ListTree,
  MessageSquare,
  Pencil,
  Table2,
  FileDown,
} from 'lucide-react';
import { simpleSelectSource, type Dialect } from '@dbstudio/sql-tools';
import { Grid } from '@/components/grid/Grid';
import { openWizard } from '@/features/jobs/actions';
import { Button } from '@/components/ui/button';
import { ErrorBox } from '@/components/ErrorBox';
import { cn } from '@/lib/utils';
import { useQueryRuntime, type ResultSet, type TabRuntime } from './runtime';
import { PlanView } from './PlanView';
import { EditableResult } from './EditableResult';
import type { SessionTarget } from './runner';

export function ResultsPanel({
  tabId,
  runtime,
  target,
  dialect,
}: {
  tabId: string;
  runtime: TabRuntime;
  target?: SessionTarget;
  dialect: Dialect;
}) {
  const { t } = useTranslation();
  const update = useQueryRuntime((s) => s.update);
  const setPanel = (panel: TabRuntime['panel']) => update(tabId, () => ({ panel }));
  const sets = runtime.results.filter((r) => r.columns.length);
  const active =
    typeof runtime.panel === 'number'
      ? runtime.results.find((r) => r.index === runtime.panel)
      : undefined;

  const tabBtn = (key: TabRuntime['panel'], label: React.ReactNode, testId?: string) => (
    <button
      key={String(key)}
      type="button"
      role="tab"
      aria-selected={runtime.panel === key}
      data-testid={testId}
      onClick={() => setPanel(key)}
      className={cn(
        'flex h-full items-center gap-1.5 border-r px-3 text-xs',
        runtime.panel === key
          ? 'bg-background text-foreground shadow-[inset_0_2px_0_var(--primary)]'
          : 'text-muted-foreground hover:bg-muted',
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="flex h-full flex-col">
      <div
        role="tablist"
        aria-label={t('query.results')}
        className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b bg-panel"
      >
        {tabBtn(
          'messages',
          <>
            <MessageSquare className="size-3.5" /> {t('query.messages')}
          </>,
          'results-messages',
        )}
        {sets.map((r, i) =>
          tabBtn(
            r.index,
            <>
              <Table2 className="size-3.5" />
              {t('query.resultN', { n: i + 1 })}
              <span className="text-muted-foreground">({r.rowCount.toLocaleString()})</span>
            </>,
            `result-tab-${i}`,
          ),
        )}
        {runtime.plan &&
          tabBtn(
            'plan',
            <>
              <ListTree className="size-3.5" /> {t('query.plan')}
            </>,
            'results-plan',
          )}
      </div>
      <div className="min-h-0 flex-1">
        {runtime.panel === 'messages' && <Messages runtime={runtime} />}
        {runtime.panel === 'plan' &&
          runtime.plan &&
          (runtime.plan.loading ? (
            <p className="p-3 text-xs text-muted-foreground">{t('common.loading')}</p>
          ) : runtime.plan.error ? (
            <ErrorBox error={runtime.plan.error} className="m-3" />
          ) : runtime.plan.result ? (
            <PlanView plan={runtime.plan.result} />
          ) : null)}
        {active && (
          <ResultView
            key={active.index}
            tabId={tabId}
            result={active}
            target={target}
            dialect={dialect}
          />
        )}
      </div>
    </div>
  );
}

function ResultView({
  tabId,
  result,
  target,
  dialect,
}: {
  tabId: string;
  result: ResultSet;
  target?: SessionTarget;
  dialect: Dialect;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  // Single-table SELECTs of plain columns can be edited in place.
  const source = result.done && target ? simpleSelectSource(result.sql, dialect) : undefined;
  const toggle = source && (
    <Button
      size="sm"
      variant={editing ? 'secondary' : 'ghost'}
      aria-pressed={editing}
      onClick={() => setEditing(!editing)}
      data-testid="result-edit"
      className="h-5 px-1.5 text-[11px]"
    >
      <Pencil /> {editing ? t('query.stopEditing') : t('query.editResult')}
    </Button>
  );
  if (editing && source && target)
    return (
      <EditableResult
        tabId={tabId}
        result={result}
        source={source}
        target={target}
        dialect={dialect}
        toolbarEnd={<span className="ml-auto">{toggle}</span>}
      />
    );
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <Grid
          aria-label={t('query.resultGrid')}
          columns={result.columns}
          rowCount={result.rows.length}
          getRow={(i) => result.rows[i]}
        />
      </div>
      <div
        className="flex h-6 shrink-0 items-center gap-3 border-t bg-panel px-3 text-[11px] text-muted-foreground"
        data-testid="result-status"
      >
        <span>{t('query.rows', { count: result.rows.length })}</span>
        {result.durationMs != null && <span>{Math.round(result.durationMs)} ms</span>}
        {result.truncated && (
          <span className="text-amber-700 dark:text-amber-400">{t('query.truncated')}</span>
        )}
        {!result.done && <span>{t('query.fetching')}</span>}
        <span className="ml-auto truncate font-mono" title={result.sql}>
          {result.sql.replace(/\s+/g, ' ').slice(0, 120)}
        </span>
        {result.done && target && result.columns.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-[11px]"
            data-testid="result-export"
            onClick={() =>
              openWizard({
                kind: 'export',
                connectionId: target.connectionId,
                database: target.database,
                schema: target.schema,
                query: { sql: result.sql, name: 'query' },
              })
            }
          >
            <FileDown /> {t('jobs.exportResult')}
          </Button>
        )}
        {toggle}
      </div>
    </div>
  );
}

function Messages({ runtime }: { runtime: TabRuntime }) {
  const { t } = useTranslation();
  if (!runtime.log.length)
    return <p className="p-3 text-xs text-muted-foreground">{t('query.noMessages')}</p>;
  return (
    <div className="h-full overflow-auto p-2 font-mono text-[12px]" data-testid="messages">
      {runtime.progress && (
        <div className="mb-2 h-1.5 overflow-hidden rounded bg-muted">
          <div
            className="h-full bg-primary transition-all"
            style={{
              width: `${(runtime.progress.done / Math.max(1, runtime.progress.total)) * 100}%`,
            }}
          />
        </div>
      )}
      {runtime.log.map((l, i) => (
        <div key={i} className="flex gap-2 border-b border-border/50 py-1">
          {l.kind === 'error' ? (
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          ) : l.kind === 'notice' ? (
            <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600" />
          ) : (
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
          )}
          <span className="shrink-0 text-muted-foreground">
            {new Date(l.time).toLocaleTimeString()}
          </span>
          <div className="min-w-0">
            <div
              className={cn(
                'whitespace-pre-wrap break-words',
                l.kind === 'error' && 'text-destructive',
              )}
            >
              {l.text}
            </div>
            {l.sql && (
              <div className="truncate text-muted-foreground">{l.sql.replace(/\s+/g, ' ')}</div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
