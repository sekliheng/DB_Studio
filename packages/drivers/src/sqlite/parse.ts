/**
 * Small helpers for reading SQLite's stored CREATE statements: SQLite keeps no catalog of checks,
 * constraint names or generated-column expressions, only the original SQL text.
 */

/** Split on commas that are not inside parentheses, quotes or brackets. */
export function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      if (ch === quote) {
        if (s[i + 1] === quote) i++;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '[') quote = ']';
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = s.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/** The text between the first "(" and its matching ")". */
export function parenBody(s: string, from = 0): { body: string; end: number } | undefined {
  const open = s.indexOf('(', from);
  if (open < 0) return undefined;
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '[') quote = ']';
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return { body: s.slice(open + 1, i), end: i };
  }
  return undefined;
}

/** Strip identifier quoting: "a""b" -> a"b, [x] -> x, `x` -> x. */
export function unquoteIdent(s: string): string {
  const t = s.trim();
  if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
  if (t.startsWith('`') && t.endsWith('`')) return t.slice(1, -1).replace(/``/g, '`');
  if (t.startsWith('[') && t.endsWith(']')) return t.slice(1, -1);
  return t;
}

/** Leading identifier of a column definition, and the rest. */
export function leadingIdent(s: string): { name: string; rest: string } {
  const t = s.trim();
  const m = /^("(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[^\s(]+)\s*([\s\S]*)$/.exec(t);
  return m ? { name: unquoteIdent(m[1]!), rest: m[2]! } : { name: t, rest: '' };
}

export interface ParsedTable {
  /** Table-level CHECK constraints (named or not). */
  checks: { name?: string; expression: string }[];
  /** Column -> generated expression. */
  generated: Map<string, { expression: string; stored: boolean }>;
  /** Column -> inline CHECK expressions. */
  columnChecks: { column: string; name?: string; expression: string }[];
  /** Names of constraints by kind, so they survive a round trip. */
  pkName?: string;
  uniqueNames: Map<string, string>;
  fkNames: string[];
  strict: boolean;
  withoutRowid: boolean;
  autoIncrement: boolean;
}

const KEYWORD_START = /^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)\b/i;

/** Pull checks, generated columns and constraint names out of a CREATE TABLE statement. */
export function parseCreateTable(sql: string): ParsedTable {
  const parsed: ParsedTable = {
    checks: [],
    generated: new Map(),
    columnChecks: [],
    uniqueNames: new Map(),
    fkNames: [],
    strict: false,
    withoutRowid: false,
    autoIncrement: /\bAUTOINCREMENT\b/i.test(sql),
  };
  const p = parenBody(sql);
  if (!p) return parsed;
  const tail = sql.slice(p.end + 1);
  parsed.strict = /\bSTRICT\b/i.test(tail);
  parsed.withoutRowid = /\bWITHOUT\s+ROWID\b/i.test(tail);

  for (const part of splitTopLevel(p.body)) {
    if (KEYWORD_START.test(part)) {
      const named = /^CONSTRAINT\s+("(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|\S+)\s+([\s\S]*)$/i.exec(
        part,
      );
      const name = named ? unquoteIdent(named[1]!) : undefined;
      const body = named ? named[2]! : part;
      if (/^CHECK\b/i.test(body)) {
        const c = parenBody(body);
        if (c) parsed.checks.push({ name, expression: c.body.trim() });
      } else if (/^PRIMARY\s+KEY/i.test(body)) {
        parsed.pkName = name;
      } else if (/^UNIQUE/i.test(body)) {
        const c = parenBody(body);
        if (c && name)
          parsed.uniqueNames.set(
            splitTopLevel(c.body)
              .map((x) => leadingIdent(x).name)
              .join(','),
            name,
          );
      } else if (/^FOREIGN\s+KEY/i.test(body)) {
        parsed.fkNames.push(name ?? '');
      }
      continue;
    }
    const { name: col, rest } = leadingIdent(part);
    const gen = /\b(?:GENERATED\s+ALWAYS\s+)?AS\s*\(/i.exec(rest);
    if (gen) {
      const g = parenBody(rest, gen.index);
      if (g)
        parsed.generated.set(col, {
          expression: g.body.trim(),
          stored: /^\s*STORED\b/i.test(rest.slice(g.end + 1)),
        });
    }
    const re = /(?:CONSTRAINT\s+("(?:[^"]|"")*"|\S+)\s+)?CHECK\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rest))) {
      const c = parenBody(rest, m.index + m[0].length - 1);
      if (!c) break;
      parsed.columnChecks.push({
        column: col,
        name: m[1] ? unquoteIdent(m[1]) : undefined,
        expression: c.body.trim(),
      });
      re.lastIndex = c.end;
    }
  }
  return parsed;
}

/** Body of a CREATE TRIGGER (between BEGIN and the final END). */
export function triggerParts(sql: string): {
  timing: 'BEFORE' | 'AFTER' | 'INSTEAD OF';
  events: ('INSERT' | 'UPDATE' | 'DELETE')[];
  updateColumns?: string[];
  when?: string;
  body: string;
} {
  const head =
    /\b(BEFORE|AFTER|INSTEAD\s+OF)?\s*(INSERT|DELETE|UPDATE(?:\s+OF\s+([\s\S]*?))?)\s+ON\s+/i.exec(
      sql,
    );
  const begin = /\bBEGIN\b/i.exec(sql);
  const timing = (head?.[1]?.toUpperCase().replace(/\s+/g, ' ') ?? 'BEFORE') as
    'BEFORE' | 'AFTER' | 'INSTEAD OF';
  const ev = head?.[2]?.trim().split(/\s+/)[0]?.toUpperCase() as 'INSERT' | 'UPDATE' | 'DELETE';
  const between = begin ? sql.slice(head ? head.index : 0, begin.index) : '';
  const when = /\bWHEN\b([\s\S]*)$/i.exec(between)?.[1]?.trim();
  const bodyText = begin ? sql.slice(begin.index + 5).replace(/\bEND\s*;?\s*$/i, '') : sql;
  return {
    timing,
    events: [ev ?? 'INSERT'],
    updateColumns: head?.[3] ? splitTopLevel(head[3]).map((c) => unquoteIdent(c)) : undefined,
    when: when || undefined,
    body: bodyText.trim(),
  };
}
