import { z } from 'zod';

/** App-level roles. Per-connection sharing (Phase 10) refines these. */
export const ROLES = ['admin', 'developer', 'viewer'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

const RANK: Record<Role, number> = { viewer: 0, developer: 1, admin: 2 };

/** True when `role` is at least as privileged as `required`. */
export function hasRole(role: Role, required: Role): boolean {
  return RANK[role] >= RANK[required];
}
