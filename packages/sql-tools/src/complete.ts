import { significant, tokenize, unquoteIdent, type Dialect, type Token } from './lexer.js';
import { splitStatements } from './split.js';

/** A table (or view) referenced in the statement, with its alias. */
export interface TableRef {
  schema?: string;
  name: string;
  alias?: string;
}

export type CompletionContext =
  /** After FROM / JOIN / UPDATE / INTO: suggest tables (and schemas). */
  | { kind: 'table'; schema?: string; prefix: string }
  /** After `x.`: columns of table/alias x, or tables of schema x. */
  | { kind: 'member'; qualifier: string; prefix: string; tables: TableRef[] }
  /** Anywhere else: columns of the tables in scope, keywords, functions. */
  | { kind: 'general'; prefix: string; tables: TableRef[] }
  /** Inside a string or comment: no suggestions. */
  | { kind: 'none' };

const TABLE_KEYWORDS = new Set([
  'FROM',
  'JOIN',
  'UPDATE',
  'INTO',
  'TABLE',
  'DESCRIBE',
  'DESC',
  'TRUNCATE',
]);
const CLAUSE_END = new Set([
  'WHERE',
  'GROUP',
  'ORDER',
  'HAVING',
  'LIMIT',
  'ON',
  'USING',
  'SET',
  'VALUES',
  'UNION',
  'EXCEPT',
  'INTERSECT',
  'WINDOW',
  'RETURNING',
  'OFFSET',
  'FETCH',
  'FOR',
  'SELECT',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'CROSS',
  'NATURAL',
  'OUTER',
  'LATERAL',
  'STRAIGHT_JOIN',
]);

/** Work out what to suggest at `offset` in `script`. */
export function completionContext(
  script: string,
  offset: number,
  dialect?: Dialect,
): CompletionContext {
  // Only look at the statement around the cursor.
  const stmt = splitStatements(script, dialect).find(
    (s) => offset >= s.start && offset <= s.end + 1,
  ) ?? {
    sql: script,
    start: 0,
    end: script.length,
  };
  const sql = script.slice(stmt.start, Math.max(stmt.end, offset));
  const rel = offset - stmt.start;
  const all = tokenize(sql, dialect);

  const at = all.find((t) => t.start < rel && rel <= t.end);
  if (at && (at.type === 'string' || at.type === 'comment')) {
    // A line comment includes everything to the newline; the cursor right after it is still inside.
    if (!(at.type === 'comment' && at.text.startsWith('--') && rel > at.end))
      return { kind: 'none' };
  }
  const tables = tablesInScope(significant(all));

  const before = significant(all.filter((t) => t.end <= rel || (t.start < rel && rel <= t.end)));
  let prefix = '';
  let last = before.at(-1);
  if (last && (last.type === 'word' || last.type === 'quoted') && last.end === rel) {
    prefix = unquoteIdent(last.text);
    before.pop();
    last = before.at(-1);
  }
  if (last?.text === '.') {
    const q = before.at(-2);
    if (q && (q.type === 'word' || q.type === 'quoted')) {
      const qualifier = unquoteIdent(q.text);
      const kw = before.at(-3);
      if (kw && kw.type === 'word' && TABLE_KEYWORDS.has(kw.text.toUpperCase()))
        return { kind: 'table', schema: qualifier, prefix };
      return { kind: 'member', qualifier, prefix, tables };
    }
  }
  if (last && last.type === 'word' && TABLE_KEYWORDS.has(last.text.toUpperCase()))
    return { kind: 'table', prefix };
  // "FROM a, |" continues the table list.
  if (last?.text === ',' && inFromList(before)) return { kind: 'table', prefix };
  return { kind: 'general', prefix, tables };
}

function inFromList(toks: Token[]): boolean {
  for (let i = toks.length - 1; i >= 0; i--) {
    const t = toks[i]!;
    if (t.type !== 'word') continue;
    const w = t.text.toUpperCase();
    if (w === 'FROM') return true;
    if (CLAUSE_END.has(w)) return false;
  }
  return false;
}

/** Tables named after FROM / JOIN / UPDATE / INTO, with aliases. */
export function tablesInScope(toks: Token[]): TableRef[] {
  const out: TableRef[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.type !== 'word') continue;
    const w = t.text.toUpperCase();
    if (!(w === 'FROM' || w === 'JOIN' || w === 'UPDATE' || w === 'INTO')) continue;
    let j = i + 1;
    // FROM a, b c, d AS e
    for (;;) {
      const ref = readTableRef(toks, j);
      if (!ref) break;
      out.push(ref.ref);
      j = ref.next;
      if (toks[j]?.text === ',' && w === 'FROM') {
        j++;
        continue;
      }
      break;
    }
  }
  return out;
}

function isIdent(t: Token | undefined): t is Token {
  return !!t && (t.type === 'word' || t.type === 'quoted');
}

function readTableRef(toks: Token[], j: number): { ref: TableRef; next: number } | undefined {
  if (toks[j]?.text === '(') return undefined; // subquery
  if (!isIdent(toks[j])) return undefined;
  const parts = [unquoteIdent(toks[j]!.text)];
  j++;
  while (toks[j]?.text === '.' && isIdent(toks[j + 1])) {
    parts.push(unquoteIdent(toks[j + 1]!.text));
    j += 2;
  }
  const name = parts.at(-1)!;
  const schema = parts.length > 1 ? parts.at(-2) : undefined;
  let alias: string | undefined;
  if (toks[j]?.type === 'word' && toks[j]!.text.toUpperCase() === 'AS') j++;
  const a = toks[j];
  if (
    isIdent(a) &&
    !(a.type === 'word' && (CLAUSE_END.has(a.text.toUpperCase()) || a.text.toUpperCase() === 'AS'))
  ) {
    alias = unquoteIdent(a.text);
    j++;
  }
  return { ref: { schema, name, alias }, next: j };
}

/** Resolve an alias or table name to the table it refers to. */
export function resolveQualifier(qualifier: string, tables: TableRef[]): TableRef | undefined {
  const q = qualifier.toLowerCase();
  return (
    tables.find((t) => t.alias?.toLowerCase() === q) ??
    tables.find((t) => t.name.toLowerCase() === q)
  );
}

/** Statement under the cursor (for "run current statement"). */
export function statementAt(
  script: string,
  offset: number,
  dialect?: Dialect,
): { sql: string; start: number; end: number } | undefined {
  const stmts = splitStatements(script, dialect);
  return (
    stmts.find((s) => offset >= s.start && offset <= s.end) ??
    // Cursor after the terminating semicolon or in trailing blank lines: previous statement.
    [...stmts].reverse().find((s) => s.end <= offset)
  );
}
