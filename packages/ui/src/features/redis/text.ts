import type { RedisText } from '@dbstudio/shared';

/** Redis text for display: bytes that are not UTF-8 are shown as hex. */
export function show(t: RedisText | undefined): string {
  if (t === undefined) return '';
  if (typeof t === 'string') return t;
  const bytes = atob(t.b64);
  let out = '';
  for (let i = 0; i < Math.min(bytes.length, 4096); i++) {
    const c = bytes.charCodeAt(i);
    out += c >= 32 && c < 127 && c !== 92 ? bytes[i] : `\\x${c.toString(16).padStart(2, '0')}`;
  }
  return bytes.length > 4096 ? `${out}…` : out;
}

export const isBinary = (t: RedisText | undefined) => typeof t === 'object';

/** Stable React key for a piece of Redis text. */
export const keyOf = (t: RedisText) => (typeof t === 'string' ? `s:${t}` : `b:${t.b64}`);

/** Pretty-printed JSON, or undefined when the text is not a JSON object or array. */
export function prettyJson(text: string): string | undefined {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return undefined;
  }
}

/** A search box entry as a SCAN pattern: plain text matches anywhere. */
export const toPattern = (text: string) => {
  const s = text.trim();
  return !s ? '*' : /[*?[\]]/.test(s) ? s : `*${s}*`;
};

/** Time to live as people say it. */
export function formatTtl(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  if (seconds < 86400)
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}
