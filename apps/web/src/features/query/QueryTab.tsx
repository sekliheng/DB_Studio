import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Group, Panel, Separator } from 'react-resizable-panels';
import type { editor, IRange } from 'monaco-editor';
import { findParameters, formatSQL, statementAt, type Dialect } from '@dbstudio/sql-tools';
import { SqlEditor } from '@/components/SqlEditor';
import { monaco } from '@/lib/monaco';
import { useWorkspace, type WorkspaceTab } from '@/stores/workspace';
import { useCapabilities, useConnection } from '@/features/connections/api';
import { clearEditorContext, registerSqlLanguageFeatures, setEditorContext } from './completion';
import { useTabRuntime } from './runtime';
import { runSql, type SessionTarget } from './runner';
import type { QueryTabState } from './actions';
import { QueryToolbar } from './QueryToolbar';
import { ResultsPanel } from './ResultsPanel';
import { SidePanel } from './SidePanel';
import { ParamsDialog } from './ParamsDialog';
import { RunConfirmDialog } from './RunConfirmDialog';
import { useExplain } from './useExplain';
import { useSaveQuery } from './useSaveQuery';
import { AiPanel } from '@/features/ai/AiPanel';
import { useAiStatus } from '@/features/ai/api';
import { insertionAfter } from '@/features/ai/insert';
import { useMe } from '@/features/auth/hooks';
import { BuilderPanel } from './builder/BuilderPanel';

export interface PendingRun {
  sql: string;
  baseOffset: number;
  mode?: 'results' | 'script';
  stopOnError?: boolean;
}

/** SQL editor tab: Monaco on top, result sets / messages / plan below, optional side panel. */
export default function QueryTab({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const tabId = tab.id;
  const state = tab.state as QueryTabState;
  const updateTab = useWorkspace((s) => s.updateTab);
  const qc = useQueryClient();
  const conn = useConnection(state.connectionId);
  const caps = useCapabilities(conn?.engine);
  const dialect = (conn?.engine ?? 'postgres') as Dialect;
  const rt = useTabRuntime(tabId);
  const [sql, setSql] = useState(state.sql ?? '');
  const [paramsFor, setParamsFor] = useState<PendingRun | null>(null);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const target: SessionTarget | undefined = state.connectionId
    ? { connectionId: state.connectionId, database: state.database, schema: state.schema }
    : undefined;

  // Persist the SQL text (debounced) so the tab survives reloads.
  useEffect(() => {
    const h = setTimeout(() => updateTab(tabId, { state: { sql } }), 400);
    return () => clearTimeout(h);
  }, [sql, tabId, updateTab]);

  // Autocomplete context follows the tab's connection / database / schema.
  const modelPath = `inmemory://query/${tabId}.sql`;
  useEffect(() => {
    registerSqlLanguageFeatures(monaco, qc);
    setEditorContext(modelPath, {
      connectionId: state.connectionId,
      database: state.database,
      schema: state.schema,
      dialect,
    });
  }, [modelPath, qc, state.connectionId, state.database, state.schema, dialect]);
  useEffect(() => () => clearEditorContext(modelPath), [modelPath]);

  const aiStatus = useAiStatus();
  const me = useMe();
  // Administrators see it before it is set up, with a way to the settings.
  const ai = Boolean(aiStatus.data && (aiStatus.data.enabled || me.data?.role === 'admin'));
  const explain = useExplain(tabId, target);
  const save = useSaveQuery(tab, sql);

  /** Text to run: the selection, the statement under the cursor, or everything. */
  const pick = (mode: 'auto' | 'current' | 'all'): { sql: string; baseOffset: number } | null => {
    const ed = editorRef.current;
    const model = ed?.getModel();
    if (!ed || !model) return null;
    const sel = ed.getSelection();
    if (mode !== 'all' && sel && !sel.isEmpty())
      return {
        sql: model.getValueInRange(sel),
        baseOffset: model.getOffsetAt(sel.getStartPosition()),
      };
    const text = model.getValue();
    if (mode === 'current') {
      const pos = ed.getPosition();
      const stmt = pos ? statementAt(text, model.getOffsetAt(pos), dialect) : undefined;
      return stmt ? { sql: stmt.sql, baseOffset: stmt.start } : null;
    }
    return { sql: text, baseOffset: 0 };
  };

  /** Puts a whole statement after the current one (or in place of the selection) and selects it. */
  const insertStatement = (text: string) => {
    const ed = editorRef.current;
    const model = ed?.getModel();
    const sel = ed?.getSelection();
    if (!ed || !model || !sel) return;
    let range: IRange = sel;
    let before = '';
    let after = '';
    if (sel.isEmpty()) {
      const offset = model.getOffsetAt(sel.getStartPosition());
      const place = insertionAfter(model.getValue(), offset, text, dialect);
      ({ before, after } = place);
      range = monaco.Range.fromPositions(model.getPositionAt(place.at));
    }
    const from = model.getOffsetAt({
      lineNumber: range.startLineNumber,
      column: range.startColumn,
    });
    ed.pushUndoStop();
    ed.executeEdits('assistant', [{ range, text: before + text + after }]);
    ed.pushUndoStop();
    const eol = model.getEOL().length;
    const normalized = (s: string) => s.replace(/\r?\n/g, eol === 2 ? '\r\n' : '\n').length;
    const start = from + normalized(before);
    const a = model.getPositionAt(start);
    const b = model.getPositionAt(start + normalized(text));
    ed.setSelection(monaco.Range.fromPositions(a, b));
    ed.revealPositionInCenterIfOutsideViewport(a);
    ed.focus();
  };

  const start = (run: PendingRun) => {
    if (!target || !run.sql.trim()) return;
    if (run.mode !== 'script' && findParameters(run.sql, dialect).length) {
      setParamsFor(run);
      return;
    }
    runSql(tabId, target, run.sql, run);
  };

  const actions = {
    run: () => {
      const p = pick('auto');
      if (p) start(p);
    },
    runCurrent: () => {
      const p = pick('current');
      if (p) start(p);
    },
    explain: (analyze: boolean) => {
      const p = pick('current');
      if (p) explain.run(p.sql, analyze);
    },
    format: () => {
      const ed = editorRef.current;
      const model = ed?.getModel();
      if (!ed || !model) return;
      const sel = ed.getSelection();
      const range = sel && !sel.isEmpty() ? sel : model.getFullModelRange();
      ed.executeEdits('format', [
        { range, text: formatSQL(model.getValueInRange(range), dialect) },
      ]);
    },
    save: () => save.save(),
  };
  const actionsRef = useRef(actions);
  useLayoutEffect(() => {
    actionsRef.current = actions;
  });

  const onMount = (ed: editor.IStandaloneCodeEditor) => {
    editorRef.current = ed;
    const { KeyMod, KeyCode } = monaco;
    const bind = (id: string, label: string, keys: number[], run: () => void) =>
      ed.addAction({ id: `dbstudio.${id}`, label, keybindings: keys, run });
    bind('run', t('query.run'), [KeyMod.CtrlCmd | KeyCode.Enter, KeyCode.F5], () =>
      actionsRef.current.run(),
    );
    bind('runCurrent', t('query.runCurrent'), [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.Enter], () =>
      actionsRef.current.runCurrent(),
    );
    bind('format', t('query.format'), [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyF], () =>
      actionsRef.current.format(),
    );
    bind('save', t('query.save'), [KeyMod.CtrlCmd | KeyCode.KeyS], () => actionsRef.current.save());
    bind('explain', t('query.explain'), [KeyMod.CtrlCmd | KeyCode.KeyE], () =>
      actionsRef.current.explain(false),
    );
    ed.focus();
  };

  const marker = rt.marker
    ? {
        start: rt.marker.offset + Math.max(0, (rt.marker.position ?? 1) - 1),
        end: rt.marker.position
          ? rt.marker.offset + rt.marker.position + 4
          : rt.marker.offset + rt.marker.length,
        message: rt.marker.message,
      }
    : null;

  return (
    <div
      className="flex h-full flex-col"
      data-testid="query-tab"
      // Capture phase: Ctrl/Cmd shortcuts work even where the browser or Monaco would take them.
      onKeyDownCapture={(e) => {
        if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
        const k = e.key.toLowerCase();
        const run =
          k === 'enter'
            ? e.shiftKey
              ? actions.runCurrent
              : actions.run
            : k === 's' && !e.shiftKey
              ? actions.save
              : k === 'f' && e.shiftKey
                ? actions.format
                : k === 'e' && !e.shiftKey
                  ? () => actions.explain(false)
                  : null;
        if (!run) return;
        e.preventDefault();
        e.stopPropagation();
        run();
      }}
    >
      {conn?.isProduction && (
        <div className="h-1 shrink-0 bg-red-600" title={t('query.production')} />
      )}
      <QueryToolbar
        tab={tab}
        state={state}
        caps={caps}
        runtime={rt}
        editor={editorRef}
        dialect={dialect}
        actions={actions}
        onRunScript={(text, stopOnError) =>
          start({ sql: text, baseOffset: 0, mode: 'script', stopOnError })
        }
        saving={save.pending}
        ai={ai}
      />
      <div className="flex min-h-0 flex-1">
        <Group orientation="vertical" className="min-w-0 flex-1">
          {state.builderOpen && state.connectionId && (
            <>
              <Panel id="builder" defaultSize="45" minSize="20">
                <BuilderPanel
                  connectionId={state.connectionId}
                  database={state.database}
                  schema={state.schema}
                  dialect={dialect}
                  query={state.builder}
                  onQuery={(builder) => updateTab(tabId, { state: { builder } })}
                  onSql={(text) => {
                    const ed = editorRef.current;
                    const model = ed?.getModel();
                    // An undoable edit, so Ctrl+Z brings back what the builder replaced.
                    if (ed && model) {
                      ed.pushUndoStop();
                      ed.executeEdits('builder', [{ range: model.getFullModelRange(), text }]);
                      ed.pushUndoStop();
                    } else setSql(text);
                  }}
                  getSql={() => editorRef.current?.getValue() ?? sql}
                />
              </Panel>
              <Separator className="h-px bg-border outline-none hover:bg-primary data-[separator=active]:bg-primary" />
            </>
          )}
          <Panel id="editor" defaultSize="55" minSize="15">
            <SqlEditor
              value={sql}
              onChange={setSql}
              dialect={dialect}
              path={modelPath}
              marker={marker}
              onMount={onMount}
              aria-label={t('query.editor')}
              options={{ readOnly: false }}
            />
          </Panel>
          <Separator className="h-px bg-border outline-none hover:bg-primary data-[separator=active]:bg-primary" />
          <Panel id="results" defaultSize="45" minSize="10">
            <ResultsPanel tabId={tabId} runtime={rt} target={target} dialect={dialect} />
          </Panel>
        </Group>
        {state.side && (
          <SidePanel
            side={state.side}
            connectionId={state.connectionId}
            ai={
              ai && (
                <AiPanel
                  tabId={tabId}
                  target={{
                    connectionId: state.connectionId,
                    database: state.database,
                    schema: state.schema,
                  }}
                  getStatement={() => pick('current')?.sql ?? ''}
                  getEditorText={() => editorRef.current?.getValue() ?? sql}
                  onInsert={insertStatement}
                />
              )
            }
            onClose={() => updateTab(tabId, { state: { side: null } })}
            onChangeSide={(side) => updateTab(tabId, { state: { side } })}
            onInsert={(text) => {
              const ed = editorRef.current;
              if (!ed) return;
              const sel = ed.getSelection();
              if (sel) ed.executeEdits('insert', [{ range: sel, text, forceMoveMarkers: true }]);
              ed.focus();
            }}
          />
        )}
      </div>
      {paramsFor && (
        <ParamsDialog
          sql={paramsFor.sql}
          dialect={dialect}
          onClose={() => setParamsFor(null)}
          onRun={(bound) => {
            const run = paramsFor;
            setParamsFor(null);
            if (target) runSql(tabId, target, bound, { ...run, baseOffset: run.baseOffset });
          }}
        />
      )}
      {rt.confirm && (
        <RunConfirmDialog
          tabId={tabId}
          confirm={rt.confirm}
          production={Boolean(conn?.isProduction)}
        />
      )}
      {explain.dialog}
      {save.dialog}
    </div>
  );
}
