import type { FastifyBaseLogger } from 'fastify';
import { ERROR_CODES, hasRole } from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { queryHistory, type ConnectionRow, type UserRow } from '../db/schema.js';
import { HttpError } from '../errors.js';

const SQL_LIMIT = 64 * 1024;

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

/** One history (audit) row. A failure to record never fails the statement itself. */
export async function recordHistory(
  app: { db: AppDb; log: FastifyBaseLogger },
  h: {
    userId: string;
    connectionId: string;
    database?: string;
    sql: string;
    durationMs: number;
    rowCount?: number | null;
    error?: string | null;
  },
): Promise<void> {
  try {
    await app.db.insert(queryHistory).values({
      userId: h.userId,
      connectionId: h.connectionId,
      database: h.database ?? null,
      sql: h.sql.slice(0, SQL_LIMIT),
      status: h.error ? 'error' : 'ok',
      durationMs: Math.round(h.durationMs),
      rowCount: h.rowCount ?? null,
      error: h.error?.slice(0, 2000) ?? null,
    });
  } catch (err) {
    app.log.warn({ err }, 'could not record history');
  }
}
