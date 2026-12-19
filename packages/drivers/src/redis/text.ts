import type { RedisText } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';

export type Arg = string | Buffer;

const decoder = new TextDecoder('utf-8', { fatal: true });

/** Bytes → text, or base64 when they are not valid UTF-8. */
export function toText(b: Buffer): RedisText {
  try {
    return decoder.decode(b).includes('\ufffd') && !b.includes('\ufffd')
      ? { b64: b.toString('base64') }
      : decoder.decode(b);
  } catch {
    return { b64: b.toString('base64') };
  }
}

export const toArg = (t: RedisText): Arg =>
  typeof t === 'string' ? t : Buffer.from(t.b64, 'base64');

/** An argument as redis-cli would need it typed. */
export function quoteArg(a: Arg): string {
  if (typeof a === 'string' && /^[\w:.@/+*-]+$/.test(a)) return a;
  if (typeof a !== 'string')
    return `"${[...a].map((b) => (b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`)).join('')}"`;
  const esc: Record<string, string> = {
    '\n': '\\n',
    '\r': '\\r',
    '\t': '\\t',
    '"': '\\"',
    '\\': '\\\\',
  };
  return `"${a.replace(
    // eslint-disable-next-line no-control-regex -- control characters are shown as \xNN
    /[\x00-\x1f"\\\x7f]/g,
    (c) => esc[c] ?? `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`,
  )}"`;
}

export const showCommand = (args: Arg[]) => args.map(quoteArg).join(' ');

/** Split a console line like redis-cli: spaces, '…' and "…" with \n \t \xNN escapes. */
export function parseCommand(line: string): Arg[] {
  const bad = (message: string): never => {
    throw new DriverError({ message, code: 'INVALID' });
  };
  const out: Arg[] = [];
  let i = 0;
  while (i < line.length) {
    if (/\s/.test(line[i]!)) {
      i++;
      continue;
    }
    const bytes: Buffer[] = [];
    let raw = false;
    while (i < line.length && !/\s/.test(line[i]!)) {
      const q = line[i]!;
      if (q !== '"' && q !== "'") {
        bytes.push(Buffer.from(String.fromCodePoint(line.codePointAt(i)!)));
        i += line.codePointAt(i)! > 0xffff ? 2 : 1;
        continue;
      }
      i++;
      for (;;) {
        if (i >= line.length) bad('Unbalanced quotes');
        const c = line[i]!;
        if (c === q) {
          i++;
          if (i < line.length && !/\s/.test(line[i]!)) bad('Expected a space after the quote');
          break;
        }
        if (c === '\\' && q === '"') {
          const hex = /^x([0-9a-f]{2})/i.exec(line.slice(i + 1, i + 4));
          if (hex) {
            const byte = parseInt(hex[1]!, 16);
            raw ||= byte > 127;
            bytes.push(Buffer.from([byte]));
            i += 4;
            continue;
          }
          const e = line[i + 1] ?? bad('Unbalanced quotes');
          bytes.push(Buffer.from({ n: '\n', r: '\r', t: '\t', b: '\b', a: '\x07' }[e] ?? e));
          i += 2;
          continue;
        }
        if (c === '\\' && q === "'" && line[i + 1] === "'") {
          bytes.push(Buffer.from("'"));
          i += 2;
          continue;
        }
        bytes.push(Buffer.from(String.fromCodePoint(line.codePointAt(i)!)));
        i += line.codePointAt(i)! > 0xffff ? 2 : 1;
      }
    }
    const arg = Buffer.concat(bytes);
    out.push(raw ? arg : arg.toString());
  }
  if (!out.length) bad('Enter a command');
  return out;
}

const MAX_REPLY = 200_000;

/** A reply as redis-cli prints it. */
export function showReply(v: unknown): string {
  const parts: string[] = [];
  let size = 0;
  const add = (s: string) => {
    size += s.length;
    parts.push(s);
  };
  const walk = (x: unknown, indent: string): void => {
    if (size > MAX_REPLY) return;
    if (x === null || x === undefined) add('(nil)');
    else if (typeof x === 'number' || typeof x === 'bigint') add(`(integer) ${x}`);
    else if (typeof x === 'boolean') add(x ? '(true)' : '(false)');
    else if (Buffer.isBuffer(x)) add(quoteAlways(x));
    else if (typeof x === 'string') add(x);
    else if (x instanceof Error) add(`(error) ${x.message}`);
    else {
      const items = Array.isArray(x)
        ? x
        : x instanceof Map
          ? [...x].flat()
          : x instanceof Set
            ? [...x]
            : Object.entries(x as object).flat();
      if (!items.length) add('(empty array)');
      const width = String(items.length).length;
      items.forEach((item, n) => {
        if (size > MAX_REPLY) return;
        const label = `${String(n + 1).padStart(width)}) `;
        if (n) add(`\n${indent}`);
        add(label);
        walk(item, indent + ' '.repeat(label.length));
      });
    }
  };
  walk(v, '');
  return size > MAX_REPLY ? `${parts.join('').slice(0, MAX_REPLY)}\n… (cut)` : parts.join('');
}

function quoteAlways(b: Buffer): string {
  const t = toText(b);
  // Multi-line text (INFO, scripts) is printed as it is.
  if (typeof t === 'string' && /\r?\n/.test(t)) return t;
  const s = quoteArg(typeof t === 'string' ? t : b);
  return s.startsWith('"') ? s : `"${s}"`;
}
