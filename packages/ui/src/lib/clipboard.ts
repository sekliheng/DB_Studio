import i18n from '@/i18n';
import { toast } from '@/lib/toast';
import { desktopBridge } from '@/lib/desktop';

/** Clipboard text: through the desktop app's bridge (no permission prompt), else the browser API. */
export async function readClipboardText(): Promise<string> {
  const bridge = desktopBridge();
  if (bridge?.clipboard) return bridge.clipboard.readText();
  return navigator.clipboard.readText();
}

export async function copyText(text: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error(i18n.t('common.copyFailed'));
  }
}
