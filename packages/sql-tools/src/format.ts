import { format as formatSql, type SqlLanguage } from 'sql-formatter';
import { significant, tokenize, type Dialect } from './lexer.js';
import { KEYWORDS } from './keywords.js';

const LANG: Record<Dialect, SqlLanguage> = {
  mysql: 'mysql',
  mariadb: 'mariadb',
  postgres: 'postgresql',
  mssql: 'transactsql',
  oracle: 'plsql',
  sqlite: 'sqlite',
};

export interface FormatOptions {
  keywordCase?: 'upper' | 'lower' | 'preserve';
  tabWidth?: number;
}

/** Beautify SQL for a dialect. Falls back to the input if the formatter cannot parse it. */
export function formatSQL(
  sql: string,
  dialect: Dialect = 'postgres',
  opts: FormatOptions = {},
): string {
  try {
    return formatSql(sql, {
      language: LANG[dialect],
      keywordCase: opts.keywordCase ?? 'upper',
      tabWidth: opts.tabWidth ?? 2,
      linesBetweenQueries: 1,
      paramTypes: { named: [':'], positional: true },
    });
  } catch {
    return sql;
  }
}

/** Collapse whitespace and drop comments, keeping strings intact. */
export function minifySQL(sql: string, dialect?: Dialect): string {
  const toks = significant(tokenize(sql, dialect));
  let out = '';
  let prev: (typeof toks)[number] | undefined;
  for (const t of toks) {
    const wordish = (x: { type: string }) => x.type !== 'punct';
    // Keep a space between two words; also keep "- -1" from collapsing into a comment.
    if (prev && ((wordish(prev) && wordish(t)) || (prev.text === '-' && t.text === '-')))
      out += ' ';
    out += t.text;
    prev = t;
  }
  return out;
}

/** Upper-case keywords only (identifiers, strings and comments untouched). */
export function uppercaseKeywords(sql: string, dialect?: Dialect): string {
  let out = '';
  for (const t of tokenize(sql, dialect)) {
    out += t.type === 'word' && KEYWORDS.has(t.text.toUpperCase()) ? t.text.toUpperCase() : t.text;
  }
  return out;
}

/** Toggle `-- ` line comments on every line of the text. */
export function toggleLineComments(text: string): string {
  const lines = text.split('\n');
  const all = lines.filter((l) => l.trim()).every((l) => /^\s*--/.test(l));
  return lines
    .map((l) => {
      if (!l.trim()) return l;
      return all ? l.replace(/^(\s*)-- ?/, '$1') : l.replace(/^(\s*)/, '$1-- ');
    })
    .join('\n');
}
