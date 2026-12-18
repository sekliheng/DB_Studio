/**
 * Split a SQL script into statements, respecting quotes, comments, dollar-quoting
 * (PostgreSQL) and MySQL-style DELIMITER directives. Returns each statement with its
 * start offset so the editor can map errors back to lines.
 *
 * Phase 0 ships the splitter because the "Run SQL file" and multi-statement editor features
 * depend on it; formatter, autocomplete metadata and the diff engine come later.
 */
import type { Dialect } from './lexer.js';

export interface SplitStatement {
  sql: string;
  start: number;
  end: number;
}

/**
 * `dialect` adds engine rules: SQL Server `GO` batches (stored code, BEGIN…END blocks and
 * batches with variables stay whole), Oracle PL/SQL units ended by a `/` line, and backslash
 * escapes in strings only for MySQL/MariaDB (and when no dialect is given).
 */
export function splitStatements(script: string, dialect?: Dialect): SplitStatement[] {
  if (dialect === 'mssql' || dialect === 'oracle') return splitBlocks(script, dialect);
  return splitSimple(
    script,
    dialect === undefined || dialect === 'mysql' || dialect === 'mariadb',
    0,
    dialect === 'sqlite',
  );
}

/** SQLite `CREATE TRIGGER … BEGIN …; …; END`: semicolons inside the body do not end it. */
const SQLITE_TRIGGER = /^\s*CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i;

function splitSimple(
  script: string,
  backslash: boolean,
  offset = 0,
  triggerBlocks = false,
): SplitStatement[] {
  const out: SplitStatement[] = [];
  let delimiter = ';';
  let i = 0;
  let stmtStart = 0;
  /** BEGIN/CASE … END nesting inside a SQLite trigger. */
  let depth = 0;
  const n = script.length;

  const push = (end: number, next: number) => {
    const raw = script.slice(stmtStart, end);
    const trimmed = raw.trim();
    if (trimmed) {
      const lead = raw.length - raw.trimStart().length;
      const start = offset + stmtStart + lead;
      out.push({ sql: trimmed, start, end: start + trimmed.length });
    }
    stmtStart = next;
  };

  while (i < n) {
    const ch = script[i]!;
    const rest2 = script.slice(i, i + 2);

    // DELIMITER directive at line start (MySQL clients)
    if ((i === 0 || script[i - 1] === '\n') && /^delimiter\s/i.test(script.slice(i, i + 10))) {
      const lineEnd = script.indexOf('\n', i);
      const line = script.slice(i, lineEnd === -1 ? n : lineEnd);
      push(i, lineEnd === -1 ? n : lineEnd + 1);
      delimiter = line.trim().split(/\s+/)[1] ?? ';';
      i = lineEnd === -1 ? n : lineEnd + 1;
      stmtStart = i;
      continue;
    }
    if (rest2 === '--' || ch === '#') {
      const e = script.indexOf('\n', i);
      i = e === -1 ? n : e + 1;
      continue;
    }
    if (rest2 === '/*') {
      const e = script.indexOf('*/', i + 2);
      i = e === -1 ? n : e + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(script, i, ch, backslash);
      continue;
    }
    if (ch === '[') {
      const e = script.indexOf(']', i + 1);
      i = e === -1 ? n : e + 1;
      continue;
    }
    if (ch === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(script.slice(i));
      if (m) {
        const tag = m[0];
        const e = script.indexOf(tag, i + tag.length);
        i = e === -1 ? n : e + tag.length;
        continue;
      }
    }
    if (triggerBlocks && /[A-Za-z_]/.test(ch) && !/[\w$]/.test(script[i - 1] ?? ' ')) {
      const word = /^[A-Za-z_]\w*/.exec(script.slice(i, i + 64))![0].toUpperCase();
      if (word === 'BEGIN' || word === 'CASE') {
        if (depth > 0 || SQLITE_TRIGGER.test(stripLeadingComments(script.slice(stmtStart, i))))
          depth++;
      } else if (word === 'END' && depth > 0) depth--;
      i += word.length;
      continue;
    }
    if (script.startsWith(delimiter, i) && depth === 0) {
      push(i, i + delimiter.length);
      i += delimiter.length;
      continue;
    }
    i++;
  }
  push(n, n);
  return out;
}

function skipQuoted(s: string, start: number, q: string, backslash = true): number {
  let i = start + 1;
  while (i < s.length) {
    const c = s[i];
    if (backslash && c === '\\' && q !== '`') {
      i += 2;
      continue;
    }
    if (c === q) {
      if (s[i + 1] === q) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return s.length;
}

/** Separator lines: `GO [n]` (SQL Server) and `/` (Oracle SQL*Plus). */
const SEPARATOR = { mssql: /^[ \t]*GO(?:[ \t]+\d+)?[ \t]*$/gim, oracle: /^[ \t]*\/[ \t]*$/gm };

/** Statements that run to the end of their batch instead of the next semicolon. */
const BLOCK_START = {
  mssql:
    /^(CREATE|ALTER|CREATE\s+OR\s+ALTER)\s+(PROC|PROCEDURE|FUNCTION|TRIGGER|VIEW)\b|^(BEGIN(?!\s+(TRAN|TRANSACTION|DISTRIBUTED)\b)|IF|WHILE|DECLARE)\b/i,
  oracle:
    /^(CREATE\s+(OR\s+REPLACE\s+)?((NON)?EDITIONABLE\s+)?(FUNCTION|PROCEDURE|PACKAGE|TRIGGER|TYPE)\b|DECLARE\b|BEGIN\b)/i,
};

/** Leading comments do not decide whether a statement is a block. */
const stripLeadingComments = (sql: string) =>
  sql.replace(/^(\s*(--[^\n]*\n|\/\*[\s\S]*?\*\/))*\s*/, '');

function splitBlocks(script: string, dialect: 'mssql' | 'oracle'): SplitStatement[] {
  const out: SplitStatement[] = [];
  const chunks: { text: string; offset: number }[] = [];
  let last = 0;
  for (const m of script.matchAll(SEPARATOR[dialect])) {
    chunks.push({ text: script.slice(last, m.index), offset: last });
    last = m.index + m[0].length;
  }
  chunks.push({ text: script.slice(last), offset: last });

  for (const chunk of chunks) {
    const parts = splitSimple(chunk.text, false, chunk.offset);
    // T-SQL variables live for one batch: a batch that declares any is sent whole.
    const whole = dialect === 'mssql' && /\bDECLARE\s+@/i.test(chunk.text);
    const blockAt = whole
      ? 0
      : parts.findIndex((p) => BLOCK_START[dialect].test(stripLeadingComments(p.sql)));
    if (blockAt < 0) {
      out.push(...parts);
      continue;
    }
    out.push(...parts.slice(0, blockAt));
    const from = parts[blockAt]!.start - chunk.offset;
    const raw = chunk.text.slice(from);
    const sql = raw.trim();
    if (sql) out.push({ sql, start: chunk.offset + from, end: chunk.offset + from + sql.length });
  }
  return out;
}
