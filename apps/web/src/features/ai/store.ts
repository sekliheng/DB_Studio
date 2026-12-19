import { create } from 'zustand';
import type { AiAsk, AiEvent, AiTask, AiTurn, ApiError } from '@dbstudio/shared';
import { ApiRequestError } from '@/lib/api';

export interface Exchange {
  id: string;
  task: AiTask;
  question: string;
  sql: string;
  answer: string;
  status: 'running' | 'done' | 'stopped' | 'error';
  error?: string;
  truncated?: boolean;
  partialSchema?: boolean;
}

const HISTORY = 10;
const TURN_CHARS = 20_000;

interface AiState {
  /** Conversations by query tab id. Kept in memory only. */
  chats: Record<string, Exchange[]>;
}
export const useAiChats = create<AiState>()(() => ({ chats: {} }));

const running = new Map<string, AbortController>();

/** Earlier answers of this tab, as the model gets to see them. */
export function toHistory(chat: Exchange[]): AiTurn[] {
  return chat
    .filter((e) => e.status === 'done' && e.answer.trim())
    .slice(-HISTORY)
    .flatMap((e) => [
      {
        role: 'user' as const,
        text: [
          e.question || e.task,
          (e.task === 'explain' || e.task === 'optimize') && `\`\`\`sql\n${e.sql}\n\`\`\``,
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, TURN_CHARS),
      },
      { role: 'assistant' as const, text: e.answer.slice(0, TURN_CHARS) },
    ]);
}

async function* readEvents(res: Response): AsyncGenerator<AiEvent> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (rest + value).split('\n');
    rest = lines.pop()!;
    for (const line of lines) if (line) yield JSON.parse(line) as AiEvent;
  }
}

export async function askAi(
  tabId: string,
  ask: Omit<AiAsk, 'history'> & { task: AiTask },
): Promise<void> {
  if (running.has(tabId)) return;
  const abort = new AbortController();
  running.set(tabId, abort);
  const before = useAiChats.getState().chats[tabId] ?? [];
  const id = crypto.randomUUID();
  const patch = (fn: (e: Exchange) => Partial<Exchange>) =>
    useAiChats.setState((s) =>
      s.chats[tabId]
        ? {
            chats: {
              ...s.chats,
              [tabId]: s.chats[tabId].map((e) => (e.id === id ? { ...e, ...fn(e) } : e)),
            },
          }
        : s,
    );
  useAiChats.setState((s) => ({
    chats: {
      ...s.chats,
      [tabId]: [
        ...before,
        {
          id,
          task: ask.task,
          question: ask.question ?? '',
          sql: ask.sql ?? '',
          answer: '',
          status: 'running',
        },
      ],
    },
  }));
  try {
    const res = await fetch('/api/ai/ask', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...ask, history: toHistory(before) } satisfies AiAsk),
      signal: abort.signal,
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => undefined)) as ApiError | undefined;
      throw new ApiRequestError(
        res.status,
        body?.error ?? { code: `HTTP_${res.status}`, message: res.statusText },
      );
    }
    for await (const ev of readEvents(res)) {
      if (ev.type === 'text') patch((e) => ({ answer: e.answer + ev.text }));
      else if (ev.type === 'error') patch(() => ({ status: 'error', error: ev.message }));
      else
        patch(() => ({
          status: 'done',
          truncated: ev.truncated,
          partialSchema: ev.partialSchema,
        }));
    }
    // The connection ended without a final event.
    patch((e) => (e.status === 'running' ? { status: 'stopped' } : {}));
  } catch (err) {
    patch(() =>
      abort.signal.aborted
        ? { status: 'stopped' }
        : { status: 'error', error: err instanceof Error ? err.message : String(err) },
    );
  } finally {
    if (running.get(tabId) === abort) running.delete(tabId);
  }
}

export function stopAi(tabId: string): void {
  running.get(tabId)?.abort();
  running.delete(tabId);
}

/** Stops and forgets a tab's conversation. */
export function clearAi(tabId: string): void {
  stopAi(tabId);
  useAiChats.setState((s) => {
    const { [tabId]: _gone, ...chats } = s.chats;
    return { chats };
  });
}
