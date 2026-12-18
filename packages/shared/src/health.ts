import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  appDb: z.enum(['postgres', 'pglite']),
  time: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
