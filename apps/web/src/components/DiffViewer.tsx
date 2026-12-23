import { DiffEditor } from '@monaco-editor/react';
import type { Dialect } from '@dbstudio/sql-tools';
import { languageFor } from '@/lib/monaco';
import { useIsDark } from '@/lib/useIsDark';
import { useSettings } from '@/stores/settings';
import { brand } from '@/lib/brand';

/** Side-by-side, read-only diff of two SQL texts (structure sync, model compare). */
export function DiffViewer({
  original,
  modified,
  dialect,
  originalLabel,
  modifiedLabel,
}: {
  original: string;
  modified: string;
  dialect?: Dialect;
  originalLabel: string;
  modifiedLabel: string;
}) {
  const dark = useIsDark();
  const fontSize = useSettings((s) => s.fontSize);
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="diff-viewer">
      <div className="grid grid-cols-2 border-b bg-panel text-[11px] font-medium text-muted-foreground">
        <span className="px-2 py-1">{originalLabel}</span>
        <span className="border-l px-2 py-1">{modifiedLabel}</span>
      </div>
      <div className="min-h-0 flex-1">
        <DiffEditor
          original={original}
          modified={modified}
          language={languageFor(dialect)}
          theme={dark ? brand.editorTheme.dark : brand.editorTheme.light}
          // Kept models avoid Monaco's "TextModel got disposed" error on unmount; fixed paths
          // reuse the same two models instead of leaking one per diff.
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          originalModelPath="inmemory://dbstudio/diff-original.sql"
          modifiedModelPath="inmemory://dbstudio/diff-modified.sql"
          options={{
            readOnly: true,
            wordWrap: 'on',
            diffWordWrap: 'on',
            originalEditable: false,
            renderSideBySide: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            fontSize,
            automaticLayout: true,
            renderOverviewRuler: false,
          }}
        />
      </div>
    </div>
  );
}
