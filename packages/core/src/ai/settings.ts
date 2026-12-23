import { eq } from 'drizzle-orm';
import {
  ERROR_CODES,
  aiSettingsInputSchema,
  type AiProvider,
  type AiSettings,
  type AiSettingsInput,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { appSettings } from '../db/schema.js';
import { HttpError } from '../errors.js';
import type { SecretBox } from '../security/crypto.js';

const KEY = 'ai.provider';
const AAD = 'ai-settings';

interface Stored {
  provider: AiProvider;
  model: string;
  baseUrl: string;
  /** Encrypted with the master key. */
  apiKey?: string;
}
export type AiConfig = Omit<Stored, 'apiKey'> & { apiKey?: string };

/** The language model the assistant uses: one for the installation, its key encrypted at rest. */
export class AiSettingsService {
  constructor(
    private readonly db: AppDb,
    private readonly secrets: SecretBox,
  ) {}

  async #stored(): Promise<Stored | undefined> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, KEY));
    return row ? (JSON.parse(row.value) as Stored) : undefined;
  }

  async get(): Promise<AiSettings | null> {
    const s = await this.#stored();
    if (!s) return null;
    const { apiKey, ...rest } = s;
    return { ...rest, hasKey: Boolean(apiKey) };
  }

  /** With the key decrypted, for calling the provider. */
  async config(): Promise<AiConfig | undefined> {
    const s = await this.#stored();
    return s && { ...s, apiKey: s.apiKey ? this.secrets.decrypt(s.apiKey, AAD) : undefined };
  }

  async set(input: AiSettingsInput | null): Promise<void> {
    if (!input) {
      await this.db.delete(appSettings).where(eq(appSettings.key, KEY));
      return;
    }
    const v = aiSettingsInputSchema.parse(input);
    const old = await this.#stored();
    const moved = old && (old.provider !== v.provider || old.baseUrl !== v.baseUrl);
    if (moved && old.apiKey && v.apiKey === undefined)
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        'Enter the API key again: the stored one belongs to another address',
      );
    if (v.provider === 'anthropic' && !(v.apiKey ?? old?.apiKey))
      throw new HttpError(400, ERROR_CODES.VALIDATION, 'Enter an API key');
    const apiKey =
      v.apiKey === undefined
        ? old?.apiKey
        : v.apiKey
          ? this.secrets.encrypt(v.apiKey, AAD)
          : undefined;
    const value = JSON.stringify({
      provider: v.provider,
      model: v.model,
      baseUrl: v.baseUrl,
      apiKey,
    } satisfies Stored);
    await this.db
      .insert(appSettings)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  }
}
