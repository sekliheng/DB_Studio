import { eq } from 'drizzle-orm';
import nodemailer from 'nodemailer';
import {
  ERROR_CODES,
  smtpSettingsSchema,
  type SmtpSettings,
  type SmtpSettingsInput,
} from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { appSettings } from '../db/schema.js';
import { HttpError } from '../errors.js';
import type { SecretBox } from '../security/crypto.js';
import type { NetworkPolicyService } from './network.js';

const KEY = 'notify.smtp';
const AAD = 'smtp-settings';

interface Stored extends Omit<SmtpSettings, 'hasPassword'> {
  /** Encrypted with the master key. */
  password?: string;
}

/** Outgoing mail for notifications: settings in the app DB, password encrypted at rest. */
export class SmtpService {
  constructor(
    private readonly db: AppDb,
    private readonly secrets: SecretBox,
    private readonly network: NetworkPolicyService,
  ) {}

  async #stored(): Promise<Stored | undefined> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, KEY));
    return row ? (JSON.parse(row.value) as Stored) : undefined;
  }

  async get(): Promise<SmtpSettings | null> {
    const s = await this.#stored();
    if (!s) return null;
    const { password, ...rest } = s;
    return { ...rest, hasPassword: Boolean(password) };
  }

  async set(input: SmtpSettingsInput | null): Promise<void> {
    if (!input) {
      await this.db.delete(appSettings).where(eq(appSettings.key, KEY));
      return;
    }
    const v = smtpSettingsSchema.parse(input);
    const old = await this.#stored();
    const password =
      v.password === undefined
        ? old?.password
        : v.password === ''
          ? undefined
          : this.secrets.encrypt(v.password, AAD);
    const value = JSON.stringify({ ...v, password } satisfies Stored);
    await this.db
      .insert(appSettings)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  }

  async send(to: string[], subject: string, text: string): Promise<void> {
    const s = await this.#stored();
    if (!s)
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        'No mail server is set up (Settings › E-mail)',
      );
    // The mail host is user-supplied: same network rules as database hosts.
    const address = await this.network.resolveAllowed(s.host);
    const transport = nodemailer.createTransport({
      host: address,
      port: s.port,
      secure: s.secure,
      // Certificates are checked against the name, not the resolved address.
      tls: { servername: s.host },
      auth: s.username
        ? { user: s.username, pass: s.password ? this.secrets.decrypt(s.password, AAD) : '' }
        : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    try {
      await transport.sendMail({ from: s.from, to, subject, text });
    } finally {
      transport.close();
    }
  }
}
