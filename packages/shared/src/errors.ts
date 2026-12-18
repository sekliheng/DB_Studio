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
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
