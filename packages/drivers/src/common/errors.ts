/**
 * Normalized database error: what the UI shows as "code + message + failing statement".
 */
export class DriverError extends Error {
  readonly code?: string;
  readonly statement?: string;
  /** 1-based character offset inside `statement`, when the engine reports one. */
  readonly position?: number;
  readonly detail?: string;

  constructor(opts: {
    message: string;
    code?: string;
    statement?: string;
    position?: number;
    detail?: string;
    cause?: unknown;
  }) {
    super(opts.message, { cause: opts.cause });
    this.name = 'DriverError';
    this.code = opts.code;
    this.statement = opts.statement;
    this.position = opts.position;
    this.detail = opts.detail;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      statement: this.statement,
      position: this.position,
    };
  }
}

export class NotSupportedError extends DriverError {
  constructor(feature: string, engine: string) {
    super({ message: `${feature} is not supported for ${engine}`, code: 'NOT_SUPPORTED' });
  }
}

/** Network-level failures where a pooled session should be discarded and reopened. */
const CONNECTION_LOST = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'PROTOCOL_CONNECTION_LOST',
  'ER_CON_COUNT_ERROR',
  '57P01', // admin_shutdown
  '08006', // connection_failure
  '08003', // connection_does_not_exist
]);

export function isConnectionLost(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  if (e?.code && CONNECTION_LOST.has(e.code)) return true;
  return /Connection terminated|connection is closed|not queryable|Can't add new command when connection is in closed state/i.test(
    e?.message ?? '',
  );
}
