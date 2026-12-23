/** How date and time values are shown. Empty: as the database sends them. */
export const DATE_FORMATS = [
  '',
  'yyyy-MM-dd HH:mm:ss',
  'dd/MM/yyyy HH:mm:ss',
  'dd.MM.yyyy HH:mm:ss',
  'MM/dd/yyyy hh:mm:ss a',
  'd MMM yyyy HH:mm:ss',
] as const;

const ISO =
  /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?\s*(Z|[+-]\d\d(?::?\d\d)?)?)?$/;

/**
 * Rewrites an ISO-like date for display only. Nothing is converted between time zones, and
 * fractions and the offset stay visible, so no part of the value gets lost. Anything else, such as
 * a time or an infinite date, is returned as it is.
 */
export function formatDate(value: string, format: string): string {
  const m = format ? ISO.exec(value) : null;
  if (!m) return value;
  const [, year, month, day, hour, minute, second = '00', fraction = '', zone = ''] = m;
  const h = Number(hour);
  const tokens: Record<string, string> = {
    yyyy: year!,
    MMM: new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }).format(
      Date.UTC(2000, Number(month) - 1, 1),
    ),
    MM: month!,
    dd: day!,
    d: String(Number(day)),
    HH: hour ?? '',
    hh: String(h % 12 || 12).padStart(2, '0'),
    mm: minute ?? '',
    ss: second + fraction,
    a: h < 12 ? 'AM' : 'PM',
  };
  const fill = (s: string) => s.replace(/yyyy|MMM|MM|dd|d|HH|hh|mm|ss|a/g, (k) => tokens[k]!);
  const split = format.search(/ (?=[Hh])/);
  const date = fill(format.slice(0, split));
  if (hour === undefined) return date;
  return `${date} ${fill(format.slice(split + 1))}${zone && ` ${zone}`}`;
}
