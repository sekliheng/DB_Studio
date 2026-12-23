import { CronExpressionParser } from 'cron-parser';
import { ERROR_CODES, type Schedule } from '@dbstudio/shared';
import { HttpError } from '../errors.js';

/** Throws a readable 400 for a bad expression or time zone. */
export function checkSchedule(s: Schedule): void {
  if (s.cron.trim().split(/\s+/).length !== 5)
    throw new HttpError(
      400,
      ERROR_CODES.VALIDATION,
      'Use five cron fields: minute hour day-of-month month day-of-week',
    );
  if (s.timezone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: s.timezone });
    } catch {
      throw new HttpError(400, ERROR_CODES.VALIDATION, `Unknown time zone "${s.timezone}"`);
    }
  }
  try {
    CronExpressionParser.parse(s.cron, { tz: s.timezone, strict: false });
  } catch (err) {
    throw new HttpError(
      400,
      ERROR_CODES.VALIDATION,
      `Invalid cron expression: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** The next `count` run times strictly after `after`. */
export function nextRuns(s: Schedule, after: Date, count = 1): Date[] {
  const e = CronExpressionParser.parse(s.cron, {
    tz: s.timezone,
    currentDate: after,
    strict: false,
  });
  return Array.from({ length: count }, () => e.next().toDate());
}
