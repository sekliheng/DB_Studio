import { DriverError } from './errors.js';

/** Throw unless `id` matches `re` (ids end up inside KILL statements). */
export function checkId(id: string, re: RegExp, what = 'session id'): string {
  if (!re.test(id)) throw new DriverError({ message: `Invalid ${what}: ${id}`, code: 'INVALID' });
  return id;
}

/** Variable names are identifiers with dots (PostgreSQL extensions use them). */
export function checkVariableName(name: string): string {
  return checkId(name, /^[A-Za-z_][A-Za-z0-9_.$#]*$/, 'variable name');
}

export const num = (v: unknown): number | undefined => {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export const text = (v: unknown): string | undefined =>
  v == null ? undefined : v instanceof Date ? v.toISOString() : String(v);

/** Long statements in the process list are cut; the grid shows the start. */
export const clip = (v: unknown, max = 2000): string | undefined => {
  const s = text(v);
  return s && s.length > max ? `${s.slice(0, max)}…` : s;
};
