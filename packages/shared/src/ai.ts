import { z } from 'zod';

/** `openai` is any server with an OpenAI-compatible chat API (also local ones, e.g. Ollama). */
export const AI_PROVIDERS = ['anthropic', 'openai'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const DEFAULT_AI_MODEL: Record<AiProvider, string> = {
  anthropic: 'claude-opus-5-5',
  openai: '',
};

export const aiSettingsInputSchema = z
  .object({
    provider: z.enum(AI_PROVIDERS),
    model: z.string().trim().min(1, 'Enter a model').max(200),
    /** Empty: the provider's own address. Required for `openai`. */
    baseUrl: z.union([z.url({ protocol: /^https?$/ }).max(500), z.literal('')]).default(''),
    /** Undefined keeps the stored key, '' removes it. */
    apiKey: z.string().max(1000).optional(),
  })
  .refine((v) => v.provider !== 'openai' || v.baseUrl, {
    path: ['baseUrl'],
    message: 'Enter the address of the API',
  });
export type AiSettingsInput = z.input<typeof aiSettingsInputSchema>;

export interface AiSettings {
  provider: AiProvider;
  model: string;
  baseUrl: string;
  hasKey: boolean;
}

/** What every user may know: whether the assistant can be used, and where questions go. */
export interface AiStatus {
  enabled: boolean;
  provider?: AiProvider;
  model?: string;
}

export const AI_TASKS = ['explain', 'optimize', 'write', 'chat'] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const aiTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1).max(100_000),
});
export type AiTurn = z.infer<typeof aiTurnSchema>;

export const aiAskSchema = z.object({
  task: z.enum(AI_TASKS),
  connectionId: z.uuid(),
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  /** The statement to explain or optimize, or the editor's text as context. */
  sql: z.string().max(50_000).default(''),
  question: z.string().max(10_000).default(''),
  history: z.array(aiTurnSchema).max(40).default([]),
});
export type AiAsk = z.input<typeof aiAskSchema>;

/** One line of the answer stream (newline-delimited JSON). */
export type AiEvent =
  | { type: 'text'; text: string }
  /** `partialSchema`: the schema was too large to send in full. */
  | { type: 'done'; truncated: boolean; partialSchema: boolean }
  | { type: 'error'; message: string };
