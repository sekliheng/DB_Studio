import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { editor } from 'monaco-editor';
import { openChart } from '@/features/charts/actions';
import {
  BarChart3,
  AlignLeft,
  BookMarked,
  ChevronDown,
  FileUp,
  Gauge,
  History,
  ListTree,
  Loader2,
  Play,
  PlaySquare,
  Save,
  Scissors,
  Square,
  TextCursorInput,
  Sparkles,
  Workflow,
} from 'lucide-react';
import type { DriverCapabilities } from '@dbstudio/shared';
import {
  minifySQL,
  toggleLineComments,
  uppercaseKeywords,
  type Dialect,
} from '@dbstudio/sql-tools';
import { Button } from '@/components/ui/button';
import { Checkbox, Select } from '@/components/ui/form';
import { Tooltip } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { toast } from '@/lib/toast';
import { useShortcutText, type CommandId } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import { useNavigator } from '@/stores/navigator';
import { useConnections, useDatabases, useDrivers, useSchemas } from '@/features/connections/api';
import { ApiRequestError } from '@/lib/api';
import type { QueryTabState } from './actions';
import type { TabRuntime } from './runtime';
import { cancelRun, closeTabSession, sendTx } from './runner';

const MAX_FILE = 16 * 1024 * 1024;

interface Props {
  tab: WorkspaceTab;
  state: QueryTabState;
  caps?: DriverCapabilities;
  runtime: TabRuntime;
  editor: RefObject<editor.IStandaloneCodeEditor | null>;
  dialect: Dialect;
  actions: {
    run(): void;
    runCurrent(): void;
    explain(analyze: boolean): void;
    format(): void;
    save(): void;
  };
  onRunScript(sql: string, stopOnError: boolean): void;
  saving: boolean;
  /** Offer the AI assistant. */
  ai: boolean;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(h);
  }, []);
  return <span className="tabular-nums">{((now - since) / 1000).toFixed(1)} s</span>;
}

export function QueryToolbar(p: Props) {
  const { t } = useTranslation();
  const updateTab = useWorkspace((s) => s.updateTab);
  const setDialog = useNavigator((s) => s.setDialog);
  const connections = useConnections();
  const drivers = useDrivers();
  const { connectionId, database, schema } = p.state;
  const dbs = useDatabases(connectionId ?? '', Boolean(connectionId));
  const schemas = useSchemas(
    connectionId ?? '',
    database ?? '',
    Boolean(connectionId && p.caps?.schemas && database),
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const [script, setScript] = useState<{ name: string; sql: string; stopOnError: boolean } | null>(
    null,
  );
  const keys = useShortcutText();
  const withKeys = (label: string, id: CommandId) =>
    keys(id) ? `${t(`query.${label}`)} (${keys(id)})` : t(`query.${label}`);
  const running = Boolean(p.runtime.runId);
  const target = connectionId ? { connectionId, database, schema } : undefined;

  const sqlEngines = new Set(
    (drivers.data?.drivers ?? []).filter((d) => d.capabilities.kind === 'sql').map((d) => d.engine),
  );
  const conns = (connections.data?.connections ?? []).filter((c) => sqlEngines.has(c.engine));
  const passwordNeeded =
    dbs.error instanceof ApiRequestError && dbs.error.code === 'PASSWORD_REQUIRED';

  const setTarget = (patch: Partial<QueryTabState>) => {
    if (patch.connectionId !== undefined && connectionId && patch.connectionId !== connectionId)
      closeTabSession(p.tab.id, connectionId);
    updateTab(p.tab.id, { state: patch });
  };

  const edit = (fn: (text: string) => string) => {
    const ed = p.editor.current;
    const model = ed?.getModel();
    if (!ed || !model) return;
    const sel = ed.getSelection();
    const range = sel && !sel.isEmpty() ? sel : model.getFullModelRange();
    ed.executeEdits('transform', [{ range, text: fn(model.getValueInRange(range)) }]);
    ed.focus();
  };

  const tool = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    opts: { disabled?: boolean; testId?: string } = {},
  ) => (
    <Tooltip content={label}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={onClick}
        disabled={opts.disabled}
        data-testid={opts.testId}
      >
        {icon}
      </Button>
    </Tooltip>
  );

  const side = (
    key: 'history' | 'saved' | 'snippets' | 'ai',
    label: string,
    icon: React.ReactNode,
  ) => (
    <Tooltip content={label}>
      <Button
        variant={p.state.side === key ? 'outline' : 'ghost'}
        size="icon"
        aria-label={label}
        aria-pressed={p.state.side === key}
        onClick={() => setTarget({ side: p.state.side === key ? null : key })}
      >
        {icon}
      </Button>
    </Tooltip>
  );

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b bg-panel px-2"
      role="toolbar"
      aria-label={t('query.toolbar')}
    >
      <Select
        aria-label={t('query.connection')}
        className="h-7 w-36 text-xs"
        value={connectionId ?? ''}
        onChange={(e) => {
          const c = conns.find((x) => x.id === e.target.value);
          setTarget({
            connectionId: e.target.value || undefined,
            database: c?.database ?? undefined,
            schema: undefined,
          });
        }}
      >
        <option value="">{t('query.chooseConnection')}</option>
        {conns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      {connectionId && p.caps?.databases && (
        <Select
          aria-label={t('query.database')}
          className="h-7 w-28 text-xs"
          value={database ?? ''}
          onChange={(e) => setTarget({ database: e.target.value || undefined, schema: undefined })}
        >
          <option value="">{t('query.defaultDatabase')}</option>
          {(dbs.data ?? (database ? [database] : [])).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </Select>
      )}
      {connectionId && p.caps?.schemas && (
        <Select
          aria-label={t('query.schema')}
          className="h-7 w-28 text-xs"
          value={schema ?? ''}
          onChange={(e) => setTarget({ schema: e.target.value || undefined })}
        >
          <option value="">{t('query.defaultSchema')}</option>
          {(schemas.data ?? (schema ? [schema] : [])).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      )}
      {passwordNeeded && connectionId && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setDialog({ kind: 'password', id: connectionId })}
        >
          {t('navigator.enterPassword')}
        </Button>
      )}
      <div className="mx-1 h-5 w-px bg-border" />
      {running ? (
        <Button
          size="sm"
          variant="destructive"
          onClick={() => cancelRun(p.tab.id)}
          data-testid="query-stop"
        >
          <Square /> {t('query.stop')}
        </Button>
      ) : (
        <Button
          size="sm"
          onClick={p.actions.run}
          disabled={!target}
          data-testid="query-run"
          title={withKeys('runHint', 'run')}
        >
          <Play /> {t('query.run')}
        </Button>
      )}
      {tool(withKeys('runCurrent', 'runCurrent'), <PlaySquare />, p.actions.runCurrent, {
        disabled: !target || running,
      })}
      {p.caps?.explain &&
        tool(withKeys('explain', 'explain'), <ListTree />, () => p.actions.explain(false), {
          disabled: !target || running,
          testId: 'query-explain',
        })}
      {p.caps?.explainAnalyze &&
        tool(t('query.explainAnalyze'), <Gauge />, () => p.actions.explain(true), {
          disabled: !target || running,
          testId: 'query-explain-analyze',
        })}
      {tool(withKeys('format', 'format'), <AlignLeft />, p.actions.format)}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={t('query.more')}>
            {t('query.more')} <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => edit((s) => minifySQL(s, p.dialect))}>
            <Scissors /> {t('query.minify')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => edit((s) => uppercaseKeywords(s, p.dialect))}>
            <TextCursorInput /> {t('query.uppercase')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => edit(toggleLineComments)}>
            <span className="w-4 text-center font-mono text-xs">--</span> {t('query.toggleComment')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!target} onSelect={() => fileRef.current?.click()}>
            <FileUp /> {t('query.runFile')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {p.caps?.transactions && target && (
        <>
          <div className="mx-1 h-5 w-px bg-border" />
          <span
            data-testid="tx-state"
            className={cn(
              'whitespace-nowrap rounded px-1.5 py-0.5 text-[11px]',
              p.runtime.inTransaction
                ? 'bg-amber-500/20 font-medium text-amber-700 dark:text-amber-300'
                : 'text-muted-foreground',
            )}
          >
            {p.runtime.inTransaction ? t('query.txOpen') : t('query.autoCommit')}
          </span>
          {!p.runtime.inTransaction ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={running}
              onClick={() => void sendTx(p.tab.id, target, 'begin')}
            >
              {t('query.begin')}
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={running}
                onClick={() => void sendTx(p.tab.id, target, 'commit')}
              >
                {t('query.commit')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={running}
                onClick={() => void sendTx(p.tab.id, target, 'rollback')}
              >
                {t('query.rollback')}
              </Button>
            </>
          )}
        </>
      )}
      {running && p.runtime.startedAt && (
        <span className="ml-2 flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          <Elapsed since={p.runtime.startedAt} />
          {p.runtime.progress && ` · ${p.runtime.progress.done}/${p.runtime.progress.total}`}
        </span>
      )}
      <div className="ml-auto flex items-center gap-0.5">
        {tool(
          withKeys('save', 'save'),
          p.saving ? <Loader2 className="animate-spin" /> : <Save />,
          p.actions.save,
          { testId: 'query-save' },
        )}
        {tool(
          t('charts.fromQuery'),
          <BarChart3 />,
          () => openChart({ connectionId, database, schema, sql: p.state.sql }),
          { disabled: !connectionId || !p.state.sql.trim() },
        )}
        <Tooltip content={t('builder.toggle')}>
          <Button
            variant={p.state.builderOpen ? 'outline' : 'ghost'}
            size="icon"
            aria-label={t('builder.toggle')}
            aria-pressed={Boolean(p.state.builderOpen)}
            disabled={!connectionId}
            onClick={() => setTarget({ builderOpen: !p.state.builderOpen })}
          >
            <Workflow />
          </Button>
        </Tooltip>
        {p.ai && side('ai', t('query.ai'), <Sparkles />)}
        {side('history', t('query.history'), <History />)}
        {side('saved', t('query.saved'), <BookMarked />)}
        {side(
          'snippets',
          t('query.snippets'),
          <span className="font-mono text-[11px] font-bold">{'{}'}</span>,
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".sql,.txt,text/plain"
        className="hidden"
        aria-hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (f.size > MAX_FILE) {
            toast.error(t('query.fileTooLarge', { mb: MAX_FILE / 1024 / 1024 }));
            return;
          }
          setScript({ name: f.name, sql: await f.text(), stopOnError: true });
        }}
      />
      {script && (
        <ConfirmDialog
          title={t('query.runFileTitle')}
          confirmLabel={t('query.run')}
          onClose={() => setScript(null)}
          onConfirm={() => {
            p.onRunScript(script.sql, script.stopOnError);
            setScript(null);
          }}
        >
          <p>
            {t('query.runFileBody', { name: script.name, kb: Math.ceil(script.sql.length / 1024) })}
          </p>
          <Checkbox
            label={t('query.stopOnError')}
            checked={script.stopOnError}
            onChange={(e) => setScript({ ...script, stopOnError: e.target.checked })}
          />
        </ConfirmDialog>
      )}
    </div>
  );
}
