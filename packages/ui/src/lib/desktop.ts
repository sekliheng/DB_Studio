/** Native features offered by the desktop app's preload script; undefined in a browser. */
export interface DesktopBridge {
  pickSqliteFile(mode: 'open' | 'create'): Promise<string | null>;
  clipboard?: { readText(): Promise<string> };
}

export function desktopBridge(): DesktopBridge | undefined {
  return (window as unknown as { treedb?: DesktopBridge }).treedb;
}
