import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eraser } from 'lucide-react';
import { SqlPreviewDialog } from '@/components/SqlPreviewDialog';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api';
import type { RedisTabState } from './actions';
import { runCommand } from './api';

interface Line {
  id: number;
  command: string;
  text: string;
  error?: boolean;
  ms?: number;
}

/** Command line for one Redis database, with history (arrow keys). */
export function ConsolePanel({ state }: { state: RedisTabState }) {
  const { t } = useTranslation();
  const { connectionId, database } = state;
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState('');
  const [recall, setRecall] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise, which React would take for a cleanup.
    void end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines]);

  const run = async (command: string, confirmed = false) => {
    setBusy(true);
    const add = (l: Omit<Line, 'id' | 'command'>) =>
      setLines((all) => [...all.slice(-199), { id: (all.at(-1)?.id ?? 0) + 1, command, ...l }]);
    try {
      const r = await runCommand(connectionId, database, command, confirmed);
      add({ text: r.text, error: r.error, ms: r.durationMs });
      setConfirm(undefined);
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'CONFIRMATION_REQUIRED') setConfirm(command);
      else {
        add({ text: (e as Error).message, error: true });
        setConfirm(undefined);
      }
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const command = text.trim();
    if (!command || busy) return;
    setText('');
    setRecall(null);
    void run(command);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const at = (recall ?? lines.length) + (e.key === 'ArrowUp' ? -1 : 1);
    if (at < 0) return;
    setRecall(at >= lines.length ? null : at);
    setText(lines[at]?.command ?? '');
  };
  return (
    <div className="flex h-full min-h-0 flex-col font-mono text-xs">
      <div
        className="min-h-0 flex-1 space-y-2 overflow-auto p-3"
        role="log"
        aria-label={t('redis.output')}
      >
        {!lines.length && (
          <p className="font-sans text-sm text-muted-foreground">{t('redis.consoleHint')}</p>
        )}
        {lines.map((l) => (
          <div key={l.id}>
            <div className="text-muted-foreground">
              {database}&gt; <span className="text-foreground">{l.command}</span>
              {l.ms !== undefined && <span className="ml-2 opacity-70">{l.ms.toFixed(1)} ms</span>}
            </div>
            <pre className={`whitespace-pre-wrap break-all ${l.error ? 'text-destructive' : ''}`}>
              {l.text}
            </pre>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex items-center gap-2 border-t px-3 py-2">
        <label htmlFor="redis-command" className="text-muted-foreground">
          {database}&gt;
        </label>
        <input
          id="redis-command"
          ref={input}
          aria-label={t('redis.command')}
          className="min-w-0 flex-1 bg-transparent outline-none"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t('redis.clear')}
          onClick={() => setLines([])}
        >
          <Eraser />
        </Button>
      </form>
      {confirm !== undefined && (
        <SqlPreviewDialog
          title={t('redis.confirmCommand')}
          description={t('redis.confirmCommandHint')}
          statements={[confirm]}
          plain
          destructive
          confirmLabel={t('nosql.execute')}
          pending={busy}
          onClose={() => setConfirm(undefined)}
          onConfirm={() => void run(confirm, true)}
        />
      )}
    </div>
  );
}
