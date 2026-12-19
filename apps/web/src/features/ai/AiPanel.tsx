import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Loader2, Square, SquarePen, Trash2 } from 'lucide-react';
import type { AiTask } from '@dbstudio/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { ErrorBox } from '@/components/ErrorBox';
import { copyText } from '@/lib/clipboard';
import { useWorkspace } from '@/stores/workspace';
import { answerParts } from './blocks';
import { useAiStatus } from './api';
import { askAi, clearAi, stopAi, useAiChats, type Exchange } from './store';

const NONE: Exchange[] = [];
const MAX_SQL = 50_000;

export interface AiTarget {
  connectionId?: string;
  database?: string;
  schema?: string;
}

/** Assistant beside the editor. Its SQL is only ever inserted; running it stays with the user. */
export function AiPanel(p: {
  tabId: string;
  target: AiTarget;
  /** The selection or the statement at the cursor. */
  getStatement(): string;
  getEditorText(): string;
  onInsert(sql: string): void;
}) {
  const { t } = useTranslation();
  const status = useAiStatus();
  const chat = useAiChats((s) => s.chats[p.tabId]) ?? NONE;
  const [question, setQuestion] = useState('');
  const [hint, setHint] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const last = chat.at(-1);
  const busy = last?.status === 'running';
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [last?.answer, last?.status]);

  if (status.data && !status.data.enabled) return <SetUpHint />;

  const ask = (task: AiTask) => {
    const { connectionId, database, schema } = p.target;
    const aboutStatement = task === 'explain' || task === 'optimize';
    const sql = aboutStatement ? p.getStatement() : p.getEditorText();
    if (!connectionId) return setHint(t('ai.needConnection'));
    if (aboutStatement && !sql.trim()) return setHint(t('ai.needStatement'));
    // Cutting a statement would change what is being asked; editor text is only context.
    if (aboutStatement && sql.length > MAX_SQL) return setHint(t('ai.tooLong'));
    setHint('');
    if (!aboutStatement) setQuestion('');
    void askAi(p.tabId, {
      task,
      connectionId,
      database,
      schema,
      sql: sql.slice(0, MAX_SQL),
      question: aboutStatement ? '' : question.trim(),
    });
  };

  return (
    <div className="flex h-full flex-col" data-testid="ai-panel">
      <div className="flex shrink-0 items-center gap-1 border-b p-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => ask('explain')}>
          {t('ai.explain')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => ask('optimize')}>
          {t('ai.optimize')}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto"
          aria-label={t('ai.clear')}
          disabled={!chat.length}
          onClick={() => clearAi(p.tabId)}
        >
          <Trash2 />
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-2 text-xs" aria-live="polite">
        {!chat.length && <p className="text-muted-foreground">{t('ai.empty')}</p>}
        {chat.map((e) => (
          <Answer key={e.id} exchange={e} onInsert={p.onInsert} />
        ))}
        <div ref={endRef} />
      </div>
      <form
        className="shrink-0 space-y-1.5 border-t p-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim() && !busy) ask('write');
        }}
      >
        {hint && (
          <p role="alert" className="text-xs text-destructive">
            {hint}
          </p>
        )}
        <Textarea
          rows={3}
          className="font-sans text-xs"
          maxLength={10_000}
          aria-label={t('ai.question')}
          placeholder={t('ai.placeholder')}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="flex items-center gap-1">
          {busy ? (
            <Button size="sm" type="button" variant="outline" onClick={() => stopAi(p.tabId)}>
              <Square /> {t('ai.stop')}
            </Button>
          ) : (
            <>
              <Button size="sm" type="submit" disabled={!question.trim()}>
                {t('ai.write')}
              </Button>
              <Button
                size="sm"
                type="button"
                variant="ghost"
                disabled={!question.trim()}
                onClick={() => ask('chat')}
              >
                {t('ai.ask')}
              </Button>
            </>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {t('ai.privacy', { model: status.data?.model ?? '' })}
        </p>
      </form>
    </div>
  );
}

function SetUpHint() {
  const { t } = useTranslation();
  const openTab = useWorkspace((s) => s.openTab);
  return (
    <div className="space-y-2 p-3 text-xs text-muted-foreground">
      <p>{t('ai.notSetUp')}</p>
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          openTab(
            { kind: 'admin-settings', title: 'workspace.settings', translate: true },
            { singleton: true },
          )
        }
      >
        {t('ai.openSettings')}
      </Button>
    </div>
  );
}

function Answer({ exchange: e, onInsert }: { exchange: Exchange; onInsert(sql: string): void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <div className="rounded-md bg-muted px-2 py-1.5">
        {e.question ? (
          <p className="whitespace-pre-wrap break-words">{e.question}</p>
        ) : (
          <>
            <p className="font-medium">{t(`ai.${e.task}`)}</p>
            <p className="line-clamp-2 break-all font-mono text-[11px] text-muted-foreground">
              {e.sql}
            </p>
          </>
        )}
      </div>
      {answerParts(e.answer).map((part, i) =>
        part.kind === 'text' ? (
          <p key={i} className="whitespace-pre-wrap break-words leading-relaxed">
            {part.text}
          </p>
        ) : (
          <div key={i} className="overflow-hidden rounded-md border">
            <pre className="max-h-72 overflow-auto p-2 font-mono text-[11px]">{part.text}</pre>
            {part.closed && (
              <div className="flex gap-1 border-t bg-panel p-1">
                <Button size="sm" variant="ghost" onClick={() => onInsert(part.text)}>
                  <SquarePen /> {t('ai.insert')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void copyText(part.text, t('navigator.ddlCopied'))}
                >
                  <Copy /> {t('common.copy')}
                </Button>
              </div>
            )}
          </div>
        ),
      )}
      {e.status === 'running' && (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> {t('ai.thinking')}
        </p>
      )}
      {e.status === 'stopped' && <p className="text-muted-foreground">{t('ai.stopped')}</p>}
      {e.truncated && <p className="text-muted-foreground">{t('ai.truncated')}</p>}
      {e.partialSchema && <p className="text-muted-foreground">{t('ai.partialSchema')}</p>}
      <ErrorBox error={e.error} />
    </div>
  );
}
