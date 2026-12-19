import { z } from 'zod';
import type { JobStatus } from './jobs.js';

/**
 * Automation: batch jobs made of steps (SQL scripts and saved wizard profiles), run on demand or
 * on a cron schedule, with e-mail / webhook notifications. Each run is an `automation` job.
 */
export const automationStepSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('sql'),
    name: z.string().max(200).optional(),
    connectionId: z.uuid(),
    database: z.string().max(256).optional(),
    sql: z.string().min(1).max(1_000_000),
  }),
  z.object({
    type: z.literal('profile'),
    name: z.string().max(200).optional(),
    profileId: z.uuid(),
  }),
]);
export type AutomationStep = z.infer<typeof automationStepSchema>;

export const NOTIFY_WHEN = ['never', 'failure', 'success', 'always'] as const;
export type NotifyWhen = (typeof NOTIFY_WHEN)[number];

export const notifySchema = z.object({
  when: z.enum(NOTIFY_WHEN).default('failure'),
  emails: z.array(z.email().max(320)).max(20).default([]),
  /** POSTed a JSON summary of the run. */
  webhookUrl: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .optional(),
});
export type NotifySettings = z.infer<typeof notifySchema>;

export const scheduleSchema = z.object({
  /** Five-field cron expression (minute hour day month weekday). */
  cron: z.string().min(9).max(200),
  /** IANA time zone; the server's when left out. */
  timezone: z.string().max(100).optional(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

export const saveAutomationSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  steps: z.array(automationStepSchema).min(1).max(50),
  /** Keep going after a failed step (the run is then reported as failed). */
  continueOnError: z.boolean().default(false),
  schedule: scheduleSchema.nullable().default(null),
  enabled: z.boolean().default(true),
  notify: notifySchema.default({ when: 'failure', emails: [] }),
  /** Accept that steps change production databases or delete data (asked when saving). */
  confirm: z.boolean().optional(),
});
export type SaveAutomationInput = z.input<typeof saveAutomationSchema>;
export type SaveAutomation = z.infer<typeof saveAutomationSchema>;

export interface Automation extends Omit<SaveAutomation, 'confirm'> {
  id: string;
  /** Whether risky steps were confirmed when the automation was saved. */
  confirmed: boolean;
  nextRunAt?: string;
  lastRunAt?: string;
  lastJobId?: string;
  lastStatus?: JobStatus;
  /** Last notification failure (SMTP or webhook), if any. */
  notifyError?: string;
  createdAt: string;
  updatedAt: string;
}

/** Why saving needs `confirm: true`, per step (1-based) — same reasons as SQL Preview. */
export interface AutomationCheck {
  confirm: { step: number; reasons: string[] }[];
  warnings: string[];
}

export const cronPreviewSchema = scheduleSchema.extend({
  count: z.number().int().min(1).max(20).default(5),
});

/** Outgoing mail server for notifications (admin setting); the password is write-only. */
export const smtpSettingsSchema = z.object({
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535).default(587),
  /** TLS from the start (port 465); otherwise STARTTLS when the server offers it. */
  secure: z.boolean().default(false),
  username: z.string().max(320).optional(),
  /** Leave out to keep the saved one; empty string clears it. */
  password: z.string().max(1000).optional(),
  from: z.string().min(3).max(320),
});
export type SmtpSettingsInput = z.input<typeof smtpSettingsSchema>;
export interface SmtpSettings extends Omit<z.infer<typeof smtpSettingsSchema>, 'password'> {
  hasPassword: boolean;
}
