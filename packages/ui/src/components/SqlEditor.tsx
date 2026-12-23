import { useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import type { Dialect } from '@dbstudio/sql-tools';
import { languageFor, monaco } from '@/lib/monaco';
import { useIsDark } from '@/lib/useIsDark';
import { useSettings } from '@/stores/settings';
import { brand } from '@/lib/brand';

export interface EditorMarker {
  /** Character offsets in the model. */
  start: number;
  end: number;
  message: string;
}

export interface SqlEditorProps {
  value: string;
  onChange?(value: string): void;
  dialect?: Dialect;
  /** Editor language other than SQL. */
  language?: 'mongo';
  /** Stable model path (one model per tab keeps undo history and completion context). */
  path?: string;
  readOnly?: boolean;
  marker?: EditorMarker | null;
  onMount?(ed: editor.IStandaloneCodeEditor): void;
  options?: editor.IStandaloneEditorConstructionOptions;
  'aria-label'?: string;
}

/** Monaco configured for SQL. Shared by the query window, designers and previews. */
export function SqlEditor(props: SqlEditorProps) {
  const dark = useIsDark();
  const fontSize = useSettings((s) => s.fontSize);
  const ref = useRef<editor.IStandaloneCodeEditor | null>(null);

  useEffect(() => {
    const ed = ref.current;
    const model = ed?.getModel();
    if (!model) return;
    if (!props.marker) {
      monaco.editor.setModelMarkers(model, 'dbstudio', []);
      return;
    }
    const s = model.getPositionAt(props.marker.start);
    const e = model.getPositionAt(Math.max(props.marker.end, props.marker.start + 1));
    monaco.editor.setModelMarkers(model, 'dbstudio', [
      {
        severity: monaco.MarkerSeverity.Error,
        message: props.marker.message,
        startLineNumber: s.lineNumber,
        startColumn: s.column,
        endLineNumber: e.lineNumber,
        endColumn: e.column,
      },
    ]);
    ed?.revealLineInCenterIfOutsideViewport(s.lineNumber);
  }, [props.marker]);

  return (
    <Editor
      value={props.value}
      path={props.path}
      language={props.language ?? languageFor(props.dialect)}
      theme={dark ? brand.editorTheme.dark : brand.editorTheme.light}
      onChange={(v) => props.onChange?.(v ?? '')}
      onMount={(ed) => {
        ref.current = ed;
        props.onMount?.(ed);
      }}
      options={{
        fontSize,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 2,
        wordWrap: 'off',
        renderLineHighlight: 'line',
        quickSuggestions: { other: true, strings: false, comments: false },
        suggestOnTriggerCharacters: true,
        fixedOverflowWidgets: true,
        readOnly: props.readOnly,
        ariaLabel: props['aria-label'],
        ...props.options,
      }}
    />
  );
}
