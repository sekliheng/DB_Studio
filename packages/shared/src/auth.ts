import { z } from 'zod';
import { roleSchema } from './roles.js';

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(256, 'Password is too long');

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(1).max(100),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** The user as the API returns it. Never contains secrets. */
export const publicUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: roleSchema,
  createdAt: z.string(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

export const meResponseSchema = z.object({ user: publicUserSchema });
export type MeResponse = z.infer<typeof meResponseSchema>;

export const authConfigResponseSchema = z.object({
  registrationOpen: z.boolean(),
  /** True until the first user (who becomes Admin) has registered. */
  needsSetup: z.boolean(),
  /** Desktop app: one local user, signed in by the app itself (no sign-in or sign-out). */
  desktop: z.boolean().default(false),
});
export type AuthConfigResponse = z.infer<typeof authConfigResponseSchema>;

export const updateUserRoleRequestSchema = z.object({ role: roleSchema });
export const usersListResponseSchema = z.object({ users: z.array(publicUserSchema) });
