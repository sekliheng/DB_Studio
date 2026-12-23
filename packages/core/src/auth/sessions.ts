import { and, eq, gt, lt } from 'drizzle-orm';
import type { AppDb } from '../db/client.js';
import { sessions, users, type UserRow } from '../db/schema.js';
import { randomToken, sha256Hex } from '../security/crypto.js';

export const SESSION_COOKIE = 'treedb_session';

export class SessionStore {
  constructor(
    private readonly db: AppDb,
    private readonly ttlMs: number,
  ) {}

  /** Returns the raw token for the cookie. Only its hash is persisted. */
  async create(
    userId: string,
    meta: { userAgent?: string; ip?: string },
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + this.ttlMs);
    await this.db.insert(sessions).values({
      id: sha256Hex(token),
      userId,
      expiresAt,
      userAgent: meta.userAgent?.slice(0, 512),
      ip: meta.ip?.slice(0, 64),
    });
    return { token, expiresAt };
  }

  async resolve(token: string): Promise<UserRow | null> {
    const rows = await this.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.id, sha256Hex(token)), gt(sessions.expiresAt, new Date())))
      .limit(1);
    return rows[0]?.user ?? null;
  }

  async destroy(token: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, sha256Hex(token)));
  }

  async destroyAllForUser(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async purgeExpired(): Promise<void> {
    await this.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  }
}
