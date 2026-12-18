// monaco-editor 0.58 ships types only for its root entry; the full editor bundle has the same API.
declare module 'monaco-editor/editor/editor.main' {
  export * from 'monaco-editor';
}
