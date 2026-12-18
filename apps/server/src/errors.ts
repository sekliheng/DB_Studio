import type { ErrorCode } from '@dbstudio/shared';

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
