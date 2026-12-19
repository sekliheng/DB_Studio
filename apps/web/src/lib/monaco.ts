import * as monaco from 'monaco-editor/editor/editor.main';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker';
import { loader } from '@monaco-editor/react';
import type { Dialect } from '@dbstudio/sql-tools';

// Bundle Monaco with the app (no CDN): the editor must work offline and behind strict CSPs.
// This module is only imported from lazily loaded features, so Monaco is its own chunk.
self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) =>
    label === 'json' ? new JsonWorker() : new EditorWorker(),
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

export { monaco };
export type Monaco = typeof monaco;

export function languageFor(dialect: Dialect | undefined): string {
  if (dialect === 'mysql' || dialect === 'mariadb') return 'mysql';
  if (dialect === 'postgres') return 'pgsql';
  return 'sql';
}
