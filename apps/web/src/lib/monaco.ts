// The full entry brings 80 languages and the JSON, CSS, HTML and TypeScript services. This is the
// editor with all its features, plus the SQL grammars only.
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/features/register.all';
import 'monaco-editor/editor/contrib/caretOperations/browser/caretOperations';
import 'monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution';
import 'monaco-editor/languages/definitions/sql/register';
import 'monaco-editor/languages/definitions/mysql/register';
import 'monaco-editor/languages/definitions/pgsql/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import { loader } from '@monaco-editor/react';
import type { Dialect } from '@dbstudio/sql-tools';

// Bundle Monaco with the app (no CDN): the editor must work offline and behind strict CSPs.
// This module is only imported from lazily loaded features, so Monaco is its own chunk.
self.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};
loader.config({ monaco });

// MongoDB documents and filters in shell syntax: JSON colors, without JSON's strict checks.
monaco.languages.register({ id: 'mongo' });
monaco.languages.setLanguageConfiguration('mongo', {
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')'],
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"', notIn: ['string'] },
    { open: "'", close: "'", notIn: ['string'] },
  ],
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
});
monaco.languages.setMonarchTokensProvider('mongo', {
  tokenizer: {
    root: [
      [/\/\/.*$/, 'comment'],
      [/\/\*/, 'comment', '@comment'],
      [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'type'],
      [/[\w$]+(?=\s*:)/, 'type'],
      [/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/, 'string'],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
      [/[A-Za-z_$][\w$]*/, 'keyword'],
    ],
    comment: [
      [/\*\//, 'comment', '@pop'],
      [/./, 'comment'],
    ],
  },
});

// TreeDB editor themes: red cursor, red-tinted selection and line highlight, red keywords.
monaco.editor.defineTheme('treedb-light', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'B91C1C', fontStyle: 'bold' },
    { token: 'operator.sql', foreground: '991B1B' },
    { token: 'string', foreground: '0F766E' },
    { token: 'number', foreground: '6D28D9' },
    { token: 'comment', foreground: '71717A', fontStyle: 'italic' },
    { token: 'predefined', foreground: 'B45309' },
  ],
  colors: {
    'editor.background': '#FFFFFF',
    'editorCursor.foreground': '#DC2626',
    'editor.selectionBackground': '#FECACA',
    'editor.inactiveSelectionBackground': '#FEE2E2',
    'editor.lineHighlightBackground': '#FEF2F2',
    'editor.lineHighlightBorder': '#FEF2F2',
    'editorLineNumber.activeForeground': '#B91C1C',
    focusBorder: '#DC2626',
  },
});
monaco.editor.defineTheme('treedb-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'F87171', fontStyle: 'bold' },
    { token: 'operator.sql', foreground: 'FCA5A5' },
    { token: 'string', foreground: '5EEAD4' },
    { token: 'number', foreground: 'C4B5FD' },
    { token: 'comment', foreground: 'A1A1AA', fontStyle: 'italic' },
    { token: 'predefined', foreground: 'FCD34D' },
  ],
  colors: {
    'editor.background': '#09090B',
    'editorCursor.foreground': '#F87171',
    'editor.selectionBackground': '#7F1D1D99',
    'editor.inactiveSelectionBackground': '#7F1D1D55',
    'editor.lineHighlightBackground': '#450A0A66',
    'editor.lineHighlightBorder': '#450A0A66',
    'editorLineNumber.activeForeground': '#F87171',
    focusBorder: '#F87171',
  },
});

export { monaco };
export type Monaco = typeof monaco;

export function languageFor(dialect: Dialect | undefined): string {
  if (dialect === 'mysql' || dialect === 'mariadb') return 'mysql';
  if (dialect === 'postgres') return 'pgsql';
  return 'sql';
}
