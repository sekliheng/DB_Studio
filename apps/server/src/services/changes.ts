import { eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { ERROR_CODES, hasRole } from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { connections, queryHistory, type ConnectionRow, type UserRow } from '../db/schema.js';
import { HttpError } from '../errors.js';

const SQL_LIMIT = 100_000;

/** The rules of every change: role, read-only connections, and confirmation. */
export function assertMayChange(
  user: Pick<UserRow, 'role'>,
  conn: Pick<ConnectionRow, 'readOnly' | 'isProduction'>,
  opts: { confirm?: boolean; destructive: boolean; what: string },
): void {
  if (!hasRole(user.role, 'developer'))
    throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Viewers can read data but not change it');
  if (conn.readOnly)
    throw new HttpError(403, ERROR_CODES.READ_ONLY, 'This connection is read-only.');
  if ((opts.destructive || conn.isProduction) && !opts.confirm)
    throw new HttpError(
      409,
      ERROR_CODES.CONFIRMATION_REQUIRED,
      conn.isProduction
        ? 'Changes on a production connection must be confirmed.'
        : `${opts.what} must be confirmed.`,
    );
}

/**
 * One row of the user's history, which is also the audit log when the connection has auditing on.
 * A failure to record never fails the statement itself, but it is logged as an error.
 */
export async function recordHistory(
  app: { db: AppDb; log: FastifyBaseLogger },
  h: {
    userId: string;
    connectionId: string;
    database?: string | null;
    sql: string;
    /** Default: from `error`. */
    status?: 'ok' | 'error' | 'cancelled';
    durationMs: number;
    rowCount?: number | null;
    error?: string | null;
    /** Written only when the connection is audited, and not shown in the user's history (jobs). */
    auditOnly?: boolean;
  },
): Promise<void> {
  try {
    const [conn] = await app.db
      .select({ name: connections.name, audited: connections.auditEnabled })
      .from(connections)
      .where(eq(connections.id, h.connectionId));
    const audited = conn?.audited ?? false;
    if (h.auditOnly && !audited) return;
    await app.db.insert(queryHistory).values({
      userId: h.userId,
      connectionId: conn ? h.connectionId : null,
      connectionName: audited ? conn!.name : null,
      audited,
      hidden: h.auditOnly ?? false,
      database: h.database ?? null,
      sql: h.sql.slice(0, SQL_LIMIT),
      status: h.status ?? (h.error ? 'error' : 'ok'),
      durationMs: Math.round(h.durationMs),
      rowCount: h.rowCount ?? null,
      error: h.error?.slice(0, 10_000) ?? null,
    });
  } catch (err) {
    app.log.error({ err }, 'could not record history');
  }
}
