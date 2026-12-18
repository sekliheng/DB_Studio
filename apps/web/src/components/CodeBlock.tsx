import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { copyText } from '@/lib/clipboard';

/** Read-only SQL display with a copy button. */
export function CodeBlock({ code, className }: { code: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={`flex flex-col ${className ?? ''}`}>
      <div className="flex h-8 shrink-0 items-center justify-end border-b px-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void copyText(code, t('navigator.ddlCopied'))}
        >
          <Copy /> {t('common.copy')}
        </Button>
      </div>
      <pre
        data-testid="ddl"
        className="min-h-0 flex-1 overflow-auto whitespace-pre p-3 font-mono text-[12px] leading-relaxed"
      >
        {code}
      </pre>
    </div>
  );
}
