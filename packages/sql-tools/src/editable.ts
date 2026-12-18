import { significant, tokenize, unquoteIdent, type Dialect, type Token } from './lexer.js';

/**
 * Check a raw WHERE condition typed in the data viewer. It is wrapped in parentheses by the
 * driver, so it must be one balanced expression with no statement separator.
 * Returns an error message, or undefined when the fragment is acceptable.
 */
export function checkWhereFragment(where: string, dialect?: Dialect): string | undefined {
  let depth = 0;
  for (const t of significant(tokenize(where, dialect))) {
    if (t.type !== 'punct') continue;
    if (t.text === ';') return 'The condition cannot contain ";"';
    if (t.text === '(') depth++;
    if (t.text === ')' && --depth < 0) return 'Unbalanced parentheses in the condition';
  }
  return depth === 0 ? undefined : 'Unbalanced parentheses in the condition';
}

export interface SelectSource {
  /** Database (MySQL) or schema (PostgreSQL) qualifier, when written. */
  qualifier?: string;
  name: string;
  /** Plain column names selected, or '*' for all columns. */
  columns: string[] | '*';
}

const CLAUSE_END = new Set(['where', 'order', 'limit', 'offset', 'fetch', 'for']);
const NOT_SIMPLE = new Set([
  'join',
  'union',
  'intersect',
  'except',
  'group',
  'having',
  'distinct',
  'window',
  'into',
  'lateral',
  'returning',
  'over',
]);

/**
 * If `sql` is a SELECT of plain columns from exactly one table (no joins, grouping, aliases or
 * expressions), return that table. The SQL editor then lets the user edit the result grid.
 */
export function simpleSelectSource(sql: string, dialect?: Dialect): SelectSource | undefined {
  const toks = significant(tokenize(sql, dialect)).filter(
    (t, i, all) => !(t.text === ';' && i === all.length - 1),
  );
  const lower = (t?: Token) => (t?.type === 'word' ? t.text.toLowerCase() : undefined);
  if (lower(toks[0]) !== 'select') return undefined;

  let depth = 0;
  let fromAt = -1;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    else if (t.text === ';') return undefined;
    else if (depth === 0 && NOT_SIMPLE.has(lower(t) ?? '')) return undefined;
    else if (depth === 0 && fromAt < 0 && lower(t) === 'from') fromAt = i;
  }
  if (fromAt < 0) return undefined;

  const ident = (t?: Token) =>
    t && (t.type === 'quoted' || (t.type === 'word' && !CLAUSE_END.has(t.text.toLowerCase())))
      ? t.type === 'quoted'
        ? unquoteIdent(t.text)
        : dialect === 'postgres'
          ? t.text.toLowerCase()
          : t.text
      : undefined;

  // FROM [qualifier.]name [[AS] alias] then the end or a clause keyword.
  let i = fromAt + 1;
  const parts: string[] = [];
  for (;;) {
    const id = ident(toks[i]);
    if (id === undefined) return undefined;
    parts.push(id);
    i++;
    if (toks[i]?.text !== '.') break;
    i++;
  }
  if (parts.length > 2) return undefined;
  let alias: string | undefined;
  if (lower(toks[i]) === 'as') i++;
  if (toks[i] && !CLAUSE_END.has(lower(toks[i]) ?? '')) {
    alias = ident(toks[i]);
    if (alias === undefined) return undefined;
    i++;
  }
  if (toks[i] && !CLAUSE_END.has(lower(toks[i]) ?? '')) return undefined;

  // Select list: *, col, t.col, t.* separated by commas.
  const items: Token[][] = [[]];
  for (let k = 1; k < fromAt; k++) {
    const t = toks[k]!;
    if (t.text === ',') items.push([]);
    else items.at(-1)!.push(t);
  }
  const table = parts.at(-1)!;
  const columns: string[] = [];
  let star = false;
  for (const item of items) {
    const texts = item.map((t) => t.text);
    if (texts.length === 1 && texts[0] === '*') star = true;
    else if (texts.length === 1 && ident(item[0])) columns.push(ident(item[0])!);
    else if (texts.length === 3 && texts[1] === '.') {
      const q = ident(item[0]);
      if (q !== (alias ?? table)) return undefined;
      if (texts[2] === '*') star = true;
      else if (ident(item[2])) columns.push(ident(item[2])!);
      else return undefined;
    } else return undefined;
  }
  return {
    qualifier: parts.length === 2 ? parts[0] : undefined,
    name: table,
    columns: star ? '*' : columns,
  };
}
