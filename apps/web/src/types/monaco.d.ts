// monaco-editor 0.58 ships types only for its root entry; the editor API has the same ones.
declare module 'monaco-editor/editor/editor.api' {
  export * from 'monaco-editor';
}
declare module 'monaco-editor/features/register.all';
declare module 'monaco-editor/editor/contrib/*';
declare module 'monaco-editor/languages/definitions/*';
