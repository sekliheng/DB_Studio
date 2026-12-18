import { z } from 'zod';

/**
 * Every API error has this shape. `dbError` is filled for database errors so the UI can
 * show "code + message + failing statement" as the quality bar requires.
 */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    dbError: z
      .object({
        code: z.string().optional(),
        message: z.string(),
        statement: z.string().optional(),
        position: z.number().optional(),
      })
      .optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const ERROR_CODES = {
  VALIDATION: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  REGISTRATION_CLOSED: 'REGISTRATION_CLOSED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INTERNAL: 'INTERNAL_ERROR',
  /** A database returned an error; see `dbError`. */
  DB_ERROR: 'DB_ERROR',
  /** The connection does not save its password; ask the user and call /open. */
  PASSWORD_REQUIRED: 'PASSWORD_REQUIRED',
  /** Target host is refused by the admin network policy. */
  NETWORK_BLOCKED: 'NETWORK_BLOCKED',
  NOT_SUPPORTED: 'NOT_SUPPORTED',
  /** The connection is read-only and the statement would write. */
  READ_ONLY: 'READ_ONLY',
  /** Production / destructive statement: resend with confirmation. */
  CONFIRMATION_REQUIRED: 'CONFIRMATION_REQUIRED',
  CANCELLED: 'CANCELLED',
  ROW_CONFLICT: 'ROW_CONFLICT',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
