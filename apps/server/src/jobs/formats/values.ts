import type { DetectedType, ImportField, ImportFormatOptions, WriteValue } from '@dbstudio/shared';
import type { GenericKind, GenericType } from '@dbstudio/drivers';
import type { RawValue } from './readers.js';

type Opts = Pick<ImportFormatOptions, 'trim' | 'emptyAsNull' | 'dateOrder' | 'decimalComma'>;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Excel dates are local wall-clock times stored as UTC: read the UTC fields. */
export function dateText(d: Date): string {
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const s = d.getUTCSeconds();
  return h || m || s ? `${date} ${pad(h)}:${pad(m)}:${pad(s)}` : date;
}

const DATE_RE =
  /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?$/;

/** A date or date-time string in ISO form, or undefined when it is not one. */
export function parseDate(s: string, order: Opts['dateOrder']): string | undefined {
  const m = DATE_RE.exec(s.trim());
  if (!m) return undefined;
  const [a, b, c] = [m[1]!, m[2]!, m[3]!];
  let y: number, mo: number, d: number;
  if (a.length === 4) [y, mo, d] = [+a, +b, +c];
  else if (c.length === 4) {
    if (order === 'MDY') [mo, d, y] = [+a, +b, +c];
    else [d, mo, y] = [+a, +b, +c];
  } else return undefined;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  const date = `${pad(y, 4)}-${pad(mo)}-${pad(d)}`;
  if (m[4] === undefined) return date;
  return `${date} ${pad(+m[4])}:${m[5]}:${m[6] ?? '00'}${m[7] ?? ''}`;
}

const TRUE = new Set(['true', 't', 'yes', 'y', 'on']);
const FALSE = new Set(['false', 'f', 'no', 'n', 'off']);
const INT_RE = /^[-+]?(0|[1-9]\d{0,17})$/;
const DEC_RE = /^[-+]?\d+\.\d+$/;
const FLOAT_RE = /^[-+]?(\d+\.?\d*|\.\d+)[eE][-+]?\d+$/;

/** A number written with a decimal comma (`1.234,5`) as `1234.5`. */
function numberText(s: string, decimalComma: boolean): string {
  return decimalComma ? s.replace(/[\s.]/g, '').replace(',', '.') : s;
}

function kindOf(v: RawValue, o: Opts): DetectedType | 'null' {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int64' : 'float64';
  if (v instanceof Date) return dateText(v).length > 10 ? 'datetime' : 'date';
  const s = o.trim ? v.trim() : v;
  if (s === '') return o.emptyAsNull ? 'null' : 'varchar';
  const lower = s.toLowerCase();
  if (TRUE.has(lower) || FALSE.has(lower)) return 'bool';
  const n = numberText(s, o.decimalComma);
  if (INT_RE.test(n)) return 'int64';
  if (DEC_RE.test(n)) return 'decimal';
  if (FLOAT_RE.test(n)) return 'float64';
  const d = parseDate(s, o.dateOrder);
  if (d) return d.length > 10 ? 'datetime' : 'date';
  return s.length > 4000 ? 'text' : 'varchar';
}

/** The narrowest type that holds both. */
function widen(a: DetectedType, b: DetectedType): DetectedType {
  if (a === b) return a;
  const nums: DetectedType[] = ['int64', 'decimal', 'float64'];
  if (nums.includes(a) && nums.includes(b))
    return nums[Math.max(nums.indexOf(a), nums.indexOf(b))]!;
  if ((a === 'date' && b === 'datetime') || (a === 'datetime' && b === 'date')) return 'datetime';
  return a === 'text' || b === 'text' ? 'text' : 'varchar';
}

/** Detect each field's type from sample rows. */
export function detectFields(names: string[], rows: RawValue[][], o: Opts): ImportField[] {
  return names.map((name, i) => {
    let type: DetectedType | undefined;
    let maxLength = 0;
    let maxScale = 0;
    let nullable = false;
    for (const r of rows) {
      const v = r[i] ?? null;
      const k = kindOf(v, o);
      const text = v === null ? '' : v instanceof Date ? dateText(v) : String(v);
      maxLength = Math.max(maxLength, text.length);
      if (k === 'decimal') {
        const n = numberText(o.trim ? text.trim() : text, o.decimalComma);
        maxScale = Math.max(maxScale, n.length - n.indexOf('.') - 1);
      }
      if (k === 'null') {
        nullable = true;
        continue;
      }
      type = type ? widen(type, k) : k;
    }
    if (!type) return { name, detected: 'varchar' as const, maxLength, maxScale, nullable: true };
    if (type === 'varchar' && maxLength > 4000) type = 'text';
    return { name, detected: type, maxLength, maxScale, nullable };
  });
}

/** A file value as text for previews. */
export function previewText(v: RawValue): string | null {
  if (v === null) return null;
  if (v instanceof Date) return dateText(v);
  return String(v);
}

/**
 * Convert a file value for a target column of the given generic kind. Values are sent as text
 * (engines convert quoted literals to the column type); booleans, NULLs and binary are typed.
 */
export function convertValue(v: RawValue, kind: GenericKind, o: Opts): WriteValue {
  if (v === null) return null;
  if (v instanceof Date) return dateText(v);
  if (typeof v === 'boolean') return kind === 'bool' ? v : String(v);
  if (typeof v === 'number') return kind === 'bool' ? v !== 0 : String(v);
  const s = o.trim ? v.trim() : v;
  if (s === '' && o.emptyAsNull) return null;
  switch (kind) {
    case 'bool': {
      const lower = s.toLowerCase();
      if (TRUE.has(lower) || lower === '1') return true;
      if (FALSE.has(lower) || lower === '0') return false;
      return s;
    }
    case 'int8':
    case 'int16':
    case 'int32':
    case 'int64':
    case 'decimal':
    case 'float32':
    case 'float64':
      return numberText(s, o.decimalComma);
    case 'date':
    case 'datetime':
    case 'timestamptz':
      return parseDate(s, o.dateOrder) ?? s;
    case 'binary':
    case 'blob':
      return /^0x([0-9a-f]{2})*$/i.test(s)
        ? { $binary: Buffer.from(s.slice(2), 'hex').toString('base64') }
        : s;
    default:
      return s;
  }
}

/** A generic column type for a detected field (sized from the sample). */
export function genericFor(f: ImportField): GenericType {
  switch (f.detected) {
    case 'varchar':
      return {
        kind: 'varchar',
        length: Math.min(4000, Math.max(50, Math.ceil((f.maxLength * 1.25) / 50) * 50)),
      };
    case 'decimal':
      return { kind: 'decimal', precision: 18, scale: Math.min(10, Math.max(2, f.maxScale)) };
    default:
      return { kind: f.detected };
  }
}
