import type { Engine } from '@dbstudio/shared';

export type TokenType =
  | 'word'
  | 'quoted' // quoted identifier: "x", `x`, [x]
  | 'string'
  | 'number'
  | 'comment'
  | 'param' // :name, ?, $1, @name
  | 'punct'
  | 'ws';

export interface Token {
  type: TokenType;
  text: string;
  start: number;
  end: number;
}

export type Dialect = Extract<
  Engine,
  'mysql' | 'mariadb' | 'postgres' | 'mssql' | 'oracle' | 'sqlite'
>;

export function isMysqlLike(d: Dialect | undefined): boolean {
  return d === 'mysql' || d === 'mariadb';
}

/**
 * A forgiving SQL tokenizer. It never throws: unterminated strings/comments run to the end.
 * Good enough for statement classification, parameter detection and autocomplete context.
 */
export function tokenize(sql: string, dialect?: Dialect): Token[] {
  const out: Token[] = [];
  const n = sql.length;
  let i = 0;
  const push = (type: TokenType, start: number, end: number) =>
    out.push({ type, text: sql.slice(start, end), start, end });

  while (i < n) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    const start = i;

    if (/\s/.test(ch)) {
      while (i < n && /\s/.test(sql[i]!)) i++;
      push('ws', start, i);
    } else if ((ch === '-' && next === '-') || (ch === '#' && isMysqlLike(dialect))) {
      while (i < n && sql[i] !== '\n') i++;
      push('comment', start, i);
    } else if (ch === '/' && next === '*') {
      const close = sql.indexOf('*/', i + 2);
      i = close === -1 ? n : close + 2;
      push('comment', start, i);
    } else if (ch === "'" || (ch === '"' && isMysqlLike(dialect))) {
      i = skipQuoted(sql, i, ch, true);
      push('string', start, i);
    } else if ((ch === 'E' || ch === 'e' || ch === 'N' || ch === 'n') && next === "'") {
      i = skipQuoted(sql, i + 1, "'", true);
      push('string', start, i);
    } else if (ch === '"' || ch === '`') {
      i = skipQuoted(sql, i, ch, false);
      push('quoted', start, i);
    } else if (ch === '[' && dialect === 'mssql') {
      const close = sql.indexOf(']', i + 1);
      i = close === -1 ? n : close + 1;
      push('quoted', start, i);
    } else if (ch === '$' && dialect === 'postgres' && /[A-Za-z_$]/.test(next ?? '')) {
      // Dollar-quoted string: $tag$ ... $tag$
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        const close = sql.indexOf(m[0], i + m[0].length);
        i = close === -1 ? n : close + m[0].length;
        push('string', start, i);
      } else {
        i++;
        push('punct', start, i);
      }
    } else if (ch === '$' && /[0-9]/.test(next ?? '')) {
      i++;
      while (i < n && /[0-9]/.test(sql[i]!)) i++;
      push('param', start, i);
    } else if (ch === '?') {
      i++;
      push('param', start, i);
    } else if (ch === ':' && next === ':') {
      i += 2;
      push('punct', start, i); // Postgres cast
    } else if (ch === ':' && /[A-Za-z_]/.test(next ?? '') && sql[i - 1] !== ':') {
      i++;
      while (i < n && /[A-Za-z0-9_]/.test(sql[i]!)) i++;
      push('param', start, i);
    } else if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next ?? ''))) {
      while (i < n && /[0-9.eE]/.test(sql[i]!)) i++;
      push('number', start, i);
    } else if (/[A-Za-z_\u0080-￿@#$]/.test(ch)) {
      while (i < n && /[A-Za-z0-9_\u0080-￿@#$]/.test(sql[i]!)) i++;
      push('word', start, i);
    } else {
      i++;
      push('punct', start, i);
    }
  }
  return out;
}

function skipQuoted(sql: string, i: number, quote: string, backslash: boolean): number {
  const n = sql.length;
  i++;
  while (i < n) {
    const c = sql[i]!;
    if (backslash && c === '\\') {
      i += 2;
      continue;
    }
    if (c === quote) {
      if (sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return n;
}

/** Tokens without whitespace and comments. */
export function significant(tokens: Token[]): Token[] {
  return tokens.filter((t) => t.type !== 'ws' && t.type !== 'comment');
}

/** Strip identifier quotes: "a""b" -> a"b, `x` -> x, [y] -> y. */
export function unquoteIdent(text: string): string {
  const q = text[0];
  if (q === '"' || q === '`') return text.slice(1, -1).replaceAll(q + q, q);
  if (q === '[') return text.slice(1, -1).replaceAll(']]', ']');
  return text;
}
