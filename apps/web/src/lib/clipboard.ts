import i18n from '@/i18n';
import { toast } from '@/lib/toast';

export async function copyText(text: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error(i18n.t('common.copyFailed'));
  }
}
