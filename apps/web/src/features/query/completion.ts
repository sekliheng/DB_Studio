import type { QueryClient } from '@tanstack/react-query';
import type { languages, editor, Position } from 'monaco-editor';
import type { CompletionTable, Snippet } from '@dbstudio/shared';
import {
  completionContext,
  functionsFor,
  keywordList,
  resolveQualifier,
  type Dialect,
} from '@dbstudio/sql-tools';
import { api } from '@/lib/api';
import { connKeys } from '@/features/connections/api';
import type { Monaco } from '@/lib/monaco';

export interface EditorContext {
  connectionId?: string;
  database?: string;
  schema?: string;
  dialect: Dialect;
}

/** Context per Monaco model (one model per query tab). */
const contexts = new Map<string, EditorContext>();
let client: QueryClient | undefined;
let registered = false;

export function setEditorContext(modelUri: string, ctx: EditorContext): void {
  contexts.set(modelUri, ctx);
}

export function clearEditorContext(modelUri: string): void {
  contexts.delete(modelUri);
}

export function fetchCompletionTables(
  qc: QueryClient,
  ctx: EditorContext,
): Promise<CompletionTable[]> {
  if (!ctx.connectionId) return Promise.resolve([]);
  const id = ctx.connectionId;
  return qc.fetchQuery({
    queryKey: [...connKeys.meta(id), 'columns', ctx.database ?? '', ''],
    queryFn: async () => {
      const q = new URLSearchParams();
      if (ctx.database) q.set('database', ctx.database);
      return (
        await api<{ tables: CompletionTable[] }>('GET', `/connections/${id}/meta/columns?${q}`)
      ).tables;
    },
    staleTime: 5 * 60_000,
  });
}

function fetchSnippets(qc: QueryClient): Promise<Snippet[]> {
  return qc.fetchQuery({
    queryKey: ['snippets'],
    queryFn: async () => (await api<{ snippets: Snippet[] }>('GET', '/snippets')).snippets,
    staleTime: 60_000,
  });
}

/** Register SQL autocomplete and hover once per page. */
export function registerSqlLanguageFeatures(monaco: Monaco, qc: QueryClient): void {
  client = qc;
  if (registered) return;
  registered = true;
  const K = monaco.languages.CompletionItemKind;

  const provider: languages.CompletionItemProvider = {
    triggerCharacters: ['.'],
    async provideCompletionItems(model: editor.ITextModel, position: Position) {
      const ctx = contexts.get(model.uri.toString());
      if (!ctx || !client) return { suggestions: [] };
      const offset = model.getOffsetAt(position);
      const cc = completionContext(model.getValue(), offset, ctx.dialect);
      if (cc.kind === 'none') return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const tables = await fetchCompletionTables(client, ctx).catch(() => [] as CompletionTable[]);
      const out: languages.CompletionItem[] = [];
      const defaultSchema = ctx.schema;
      const tableItem = (t: CompletionTable, qualified: boolean): languages.CompletionItem => ({
        label: { label: t.name, description: t.schema },
        kind: t.kind === 'view' ? K.Interface : K.Struct,
        insertText:
          qualified && t.schema && t.schema !== defaultSchema && t.schema !== 'public'
            ? `${t.schema}.${t.name}`
            : t.name,
        detail: `${t.kind} · ${t.columns.length} columns`,
        sortText: `1${t.schema === defaultSchema ? '0' : '1'}${t.name}`,
        range,
      });
      const schemas = [...new Set(tables.map((t) => t.schema).filter(Boolean))] as string[];
      const findTable = (name: string, schema?: string) =>
        tables.find(
          (t) =>
            t.name.toLowerCase() === name.toLowerCase() &&
            (!schema || t.schema?.toLowerCase() === schema.toLowerCase()) &&
            (schema ||
              !defaultSchema ||
              t.schema === defaultSchema ||
              tables.filter((x) => x.name === t.name).length === 1),
        ) ?? tables.find((t) => t.name.toLowerCase() === name.toLowerCase());

      if (cc.kind === 'table') {
        for (const t of tables)
          if (!cc.schema || t.schema?.toLowerCase() === cc.schema.toLowerCase())
            out.push(tableItem(t, !cc.schema));
        if (!cc.schema)
          for (const s of schemas)
            out.push({
              label: s,
              kind: K.Module,
              insertText: s,
              detail: 'schema',
              sortText: `2${s}`,
              range,
            });
      } else if (cc.kind === 'member') {
        const ref = resolveQualifier(cc.qualifier, cc.tables);
        const t = ref ? findTable(ref.name, ref.schema) : findTable(cc.qualifier);
        if (t) {
          t.columns.forEach((c, i) =>
            out.push({
              label: { label: c.name, description: c.dataType },
              kind: K.Field,
              insertText: c.name,
              detail: `${t.name}.${c.name}`,
              sortText: `0${String(i).padStart(4, '0')}`,
              range,
            }),
          );
        } else if (schemas.some((s) => s.toLowerCase() === cc.qualifier.toLowerCase())) {
          for (const x of tables)
            if (x.schema?.toLowerCase() === cc.qualifier.toLowerCase())
              out.push(tableItem(x, false));
        }
      } else {
        for (const ref of cc.tables) {
          const t = findTable(ref.name, ref.schema);
          t?.columns.forEach((c) =>
            out.push({
              label: { label: c.name, description: `${ref.alias ?? t.name} · ${c.dataType}` },
              kind: K.Field,
              insertText: c.name,
              detail: `${t.name}.${c.name}`,
              sortText: `0${c.name}`,
              range,
            }),
          );
        }
        for (const t of tables) out.push(tableItem(t, true));
        for (const f of functionsFor(ctx.dialect))
          out.push({
            label: f,
            kind: K.Function,
            insertText: `${f}($0)`,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            sortText: `3${f}`,
            range,
          });
        for (const kw of keywordList())
          out.push({ label: kw, kind: K.Keyword, insertText: kw, sortText: `4${kw}`, range });
        const snippets = await fetchSnippets(client).catch(() => [] as Snippet[]);
        for (const s of snippets)
          out.push({
            label: { label: s.prefix, description: s.name },
            kind: K.Snippet,
            insertText: s.body,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            documentation: s.description,
            sortText: `2${s.prefix}`,
            range,
          });
      }
      return { suggestions: out };
    },
  };

  const hover: languages.HoverProvider = {
    async provideHover(model, position) {
      const ctx = contexts.get(model.uri.toString());
      const word = model.getWordAtPosition(position);
      if (!ctx || !word || !client) return null;
      const tables = await fetchCompletionTables(client, ctx).catch(() => []);
      const t = tables.find((x) => x.name.toLowerCase() === word.word.toLowerCase());
      if (!t) return null;
      const cols = t.columns.map((c) => `| ${c.name} | ${c.dataType} |`).join('\n');
      return {
        range: new monaco.Range(
          position.lineNumber,
          word.startColumn,
          position.lineNumber,
          word.endColumn,
        ),
        contents: [
          { value: `**${t.schema ? `${t.schema}.` : ''}${t.name}** (${t.kind})` },
          { value: `| column | type |\n|---|---|\n${cols}` },
        ],
      };
    },
  };

  for (const lang of ['sql', 'mysql', 'pgsql']) {
    monaco.languages.registerCompletionItemProvider(lang, provider);
    monaco.languages.registerHoverProvider(lang, hover);
  }
}
