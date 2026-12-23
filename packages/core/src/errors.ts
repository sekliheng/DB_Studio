import { ERROR_CODES, type ApiError, type ErrorCode } from '@dbstudio/shared';
import { DriverError } from '@dbstudio/drivers';

/** Throw from route handlers; the error plugin turns it into the shared ApiError shape. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Map any thrown value to the ApiError body (used by the HTTP error handler and the WebSocket). */
export function driverErrorBody(err: DriverError): ApiError['error'] {
  const notSupported = err.code === 'NOT_SUPPORTED';
  return {
    code: notSupported ? ERROR_CODES.NOT_SUPPORTED : ERROR_CODES.DB_ERROR,
    message: err.message,
    dbError: {
      code: err.code,
      message: err.message,
      statement: err.statement,
      position: err.position,
    },
  };
}

export function toApiErrorBody(err: unknown): ApiError['error'] {
  if (err instanceof HttpError)
    return { code: err.code, message: err.message, details: err.details };
  if (err instanceof DriverError) return driverErrorBody(err);
  return { code: ERROR_CODES.INTERNAL, message: err instanceof Error ? err.message : String(err) };
}
