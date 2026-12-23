/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Product brand: `treedb` in the desktop build, unset (default brand) on the web. */
  readonly VITE_BRAND?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
