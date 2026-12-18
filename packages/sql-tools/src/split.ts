/**
 * Split a SQL script into statements, respecting quotes, comments, dollar-quoting
 * (PostgreSQL) and MySQL-style DELIMITER directives. Returns each statement with its
 * start offset so the editor can map errors back to lines.
 *
 * Phase 0 ships the splitter because the "Run SQL file" and multi-statement editor features
 * depend on it; formatter, autocomplete metadata and the diff engine come later.
 */
export interface SplitStatement {
  sql: string;
  start: number;
  end: number;
}

export function splitStatements(script: string): SplitStatement[] {
  const out: SplitStatement[] = [];
  let delimiter = ';';
  let i = 0;
  let stmtStart = 0;
  const n = script.length;

  const push = (end: number, next: number) => {
    const raw = script.slice(stmtStart, end);
    const trimmed = raw.trim();
    if (trimmed) {
      const lead = raw.length - raw.trimStart().length;
      out.push({ sql: trimmed, start: stmtStart + lead, end: stmtStart + lead + trimmed.length });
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
      i = skipQuoted(script, i, ch);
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
    if (script.startsWith(delimiter, i)) {
      push(i, i + delimiter.length);
      i += delimiter.length;
      continue;
    }
    i++;
  }
  push(n, n);
  return out;
}

function skipQuoted(s: string, start: number, q: string): number {
  let i = start + 1;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && q !== '`') {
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
