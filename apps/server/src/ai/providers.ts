import Anthropic from '@anthropic-ai/sdk';
import { ERROR_CODES, type AiProvider, type AiTurn } from '@dbstudio/shared';
import { HttpError } from '../errors.js';
import type { AiConfig } from './settings.js';

export interface AiRequest {
  /** Fixed instructions, then the (long, repeated) schema. */
  rules: string;
  context: string;
  messages: AiTurn[];
}

export type AiStop = 'complete' | 'truncated' | 'refused';

/** Yields text as it arrives; returns why the answer ended. */
type Provider = (
  config: AiConfig,
  request: AiRequest,
  signal: AbortSignal,
) => AsyncGenerator<string, AiStop>;

const MAX_TOKENS = 16_000;

/** Models for which the API can let another model answer when a safety check declines by mistake. */
const WITH_FALLBACK = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
]);

const unavailable = (message: string) => new HttpError(502, ERROR_CODES.INTERNAL, message);

/** Provider errors in plain words. The provider's own text is kept: it names the real problem. */
function failure(status: number | undefined, detail: string): HttpError {
  if (status === 401 || status === 403)
    return unavailable(`The AI provider refused the API key: ${detail}`);
  if (status === 404) return unavailable(`The AI provider does not know this model: ${detail}`);
  if (status === 429)
    return new HttpError(
      429,
      ERROR_CODES.RATE_LIMITED,
      'The AI provider is receiving too many requests. Try again in a moment.',
    );
  return unavailable(`The AI provider returned an error: ${detail}`);
}

const anthropic: Provider = async function* (config, request, signal) {
  const client = new Anthropic({
    apiKey: config.apiKey ?? null,
    // Only the configured key counts, never credentials of the server's environment.
    authToken: null,
    baseURL: config.baseUrl || 'https://api.anthropic.com',
    logLevel: 'off',
  });
  const fallback = !config.baseUrl && WITH_FALLBACK.has(config.model);
  try {
    const stream = client.beta.messages.stream(
      {
        model: config.model,
        max_tokens: MAX_TOKENS,
        system: [
          { type: 'text', text: request.rules },
          { type: 'text', text: request.context, cache_control: { type: 'ephemeral' } },
        ],
        messages: request.messages.map((m) => ({ role: m.role, content: m.text })),
        ...(fallback && {
          betas: ['server-side-fallback-2026-07-01' as const],
          fallbacks: 'default' as const,
        }),
      },
      { signal },
    );
    for await (const event of stream)
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta')
        yield event.delta.text;
    const { stop_reason } = await stream.finalMessage();
    if (stop_reason === 'refusal') return 'refused';
    return stop_reason === 'max_tokens' ? 'truncated' : 'complete';
  } catch (err) {
    if (err instanceof Anthropic.APIUserAbortError) throw err;
    if (err instanceof Anthropic.APIConnectionError)
      throw unavailable('The AI provider cannot be reached');
    if (err instanceof Anthropic.APIError) throw failure(err.status, err.message);
    throw err;
  }
};

interface ChatChunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  error?: { message?: string };
}

/** The data lines of a server-sent event stream. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let rest = '';
  const decoder = new TextDecoder();
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(part, { stream: true });
    const lines = rest.split(/\r?\n/);
    rest = lines.pop()!;
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim();
  }
  if (rest.startsWith('data:')) yield rest.slice(5).trim();
}

/** Any server with an OpenAI-compatible `/chat/completions` endpoint. */
const openai: Provider = async function* (config, request, signal) {
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      signal,
      // A redirect could lead past the network policy, and would carry the key along.
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        ...(config.apiKey && { authorization: `Bearer ${config.apiKey}` }),
      },
      body: JSON.stringify({
        model: config.model,
        stream: true,
        messages: [
          { role: 'system', content: `${request.rules}\n\n${request.context}` },
          ...request.messages.map((m) => ({ role: m.role, content: m.text })),
        ],
      }),
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw unavailable('The AI provider cannot be reached');
  }
  if (!res.ok || !res.body) {
    const text = (await res.text().catch(() => '')).slice(0, 2000);
    let detail = text;
    try {
      detail = (JSON.parse(text) as ChatChunk).error?.message ?? text;
    } catch {
      // not JSON: show it as it is
    }
    throw failure(res.status, detail.slice(0, 500) || res.statusText);
  }
  let stop: AiStop = 'complete';
  for await (const data of sseData(res.body)) {
    if (data === '[DONE]') break;
    const chunk = JSON.parse(data) as ChatChunk;
    if (chunk.error) throw failure(undefined, chunk.error.message ?? 'unknown error');
    const choice = chunk.choices?.[0];
    if (choice?.delta?.content) yield choice.delta.content;
    if (choice?.finish_reason === 'length') stop = 'truncated';
    if (choice?.finish_reason === 'content_filter') stop = 'refused';
  }
  return stop;
};

export const PROVIDERS: Record<AiProvider, Provider> = { anthropic, openai };
