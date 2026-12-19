import {
  AGGREGATES,
  emptyBuilderQuery,
  type Aggregate,
  type BuilderColumn,
  type BuilderCondition,
  type BuilderQuery,
  type BuilderTable,
  type ConditionOp,
  type JoinType,
} from '@dbstudio/shared';
import {
  isMysqlLike,
  significant,
  tokenize,
  unquoteIdent,
  type Dialect,
  type Token,
} from './lexer.js';

/**
 * SQL → visual query builder, for simple SELECTs: one FROM list with joins on column equalities,
 * WHERE/HAVING as `left op right` conditions joined by AND/OR, GROUP BY, ORDER BY and a row
 * limit. Anything else (subqueries in FROM, UNION, CTEs, BETWEEN, OFFSET…) returns null, and the
 * builder keeps its current state.
 */

type Toks = Token[];
const low = (t?: Token) => (t?.type === 'word' ? t.text.toLowerCase() : undefined);
const isName = (t?: Token) => t?.type === 'word' || t?.type === 'quoted';

/** Splits at top-level tokens matching `at` (outside parentheses). */
function splitTop(
  toks: Toks,
  at: (t: Token, i: number) => boolean,
): { parts: Toks[]; seps: Token[] } {
  const parts: Toks[] = [[]];
  const seps: Token[] = [];
  let depth = 0;
  toks.forEach((t, i) => {
    if (t.text === '(') depth++;
    if (t.text === ')') depth--;
    if (depth === 0 && at(t, i)) {
      seps.push(t);
      parts.push([]);
    } else parts.at(-1)!.push(t);
  });
  return { parts, seps };
}

const CLAUSES = ['select', 'from', 'where', 'group', 'having', 'order', 'limit', 'fetch'] as const;
type Clause = (typeof CLAUSES)[number];
const REJECT = new Set([
  'union',
  'intersect',
  'except',
  'with',
  'into',
  'offset',
  'window',
  'for',
  'returning',
]);

const OPS: [string[], ConditionOp][] = [
  [['is', 'not', 'null'], 'IS NOT NULL'],
  [['is', 'null'], 'IS NULL'],
  [['not', 'like'], 'NOT LIKE'],
  [['like'], 'LIKE'],
  [['in'], 'IN'],
  [['<', '='], '<='],
  [['>', '='], '>='],
  [['<', '>'], '<>'],
  [['!', '='], '<>'],
  [['='], '='],
  [['<'], '<'],
  [['>'], '>'],
];

export function parseSimpleSelect(sql: string, dialect?: Dialect): BuilderQuery | null {
  const all = significant(tokenize(sql, dialect)).filter(
    (t, i, a) => !(t.text === ';' && i === a.length - 1),
  );
  const text = (toks: Toks) => (toks.length ? sql.slice(toks[0]!.start, toks.at(-1)!.end) : '');
  if (low(all[0]) !== 'select') return null;

  // Cut the statement into clauses at top-level keywords.
  const clauses = new Map<Clause, Toks>();
  let current: Clause | undefined;
  let depth = 0;
  for (let i = 0; i < all.length; i++) {
    const t = all[i]!;
    if (t.text === ';') return null;
    if (t.text === '(') depth++;
    if (t.text === ')') depth--;
    const w = low(t);
    if (depth === 0 && w && REJECT.has(w)) return null;
    if (depth === 0 && w && (CLAUSES as readonly string[]).includes(w)) {
      if (clauses.has(w as Clause)) return null;
      if (w === 'group' || w === 'order') {
        if (low(all[i + 1]) !== 'by') return null;
        i++;
      }
      current = w as Clause;
      clauses.set(current, []);
      continue;
    }
    if (!current) return null;
    clauses.get(current)!.push(t);
  }
  const from = clauses.get('from');
  if (!from?.length) return null;

  const q = emptyBuilderQuery();
  const mysql = isMysqlLike(dialect);

  /* FROM: table [alias] { [type] JOIN table [alias] ON a.x = b.y [AND …] | , table [alias] } */
  const byRef = new Map<string, BuilderTable>();
  const readTable = (toks: Toks): BuilderTable | null => {
    const parts: string[] = [];
    let i = 0;
    while (isName(toks[i])) {
      parts.push(unquoteIdent(toks[i]!.text));
      i++;
      if (toks[i]?.text !== '.') break;
      i++;
    }
    if (!parts.length || parts.length > 3) return null;
    if (low(toks[i]) === 'as') i++;
    const alias = isName(toks[i]) ? unquoteIdent(toks[i]!.text) : undefined;
    if (alias !== undefined) i++;
    if (i !== toks.length) return null;
    const name = parts.at(-1)!;
    const qual = parts.slice(0, -1);
    const t: BuilderTable = {
      id: `t${q.tables.length + 1}`,
      name,
      ...(qual.length === 2
        ? { database: qual[0], schema: qual[1] }
        : qual.length === 1
          ? mysql
            ? { database: qual[0] }
            : { schema: qual[0] }
          : {}),
      ...(alias ? { alias } : {}),
      x: q.tables.length * 280,
      y: 0,
    };
    const key = (alias ?? name).toLowerCase();
    if (byRef.has(key)) return null;
    byRef.set(key, t);
    q.tables.push(t);
    return t;
  };

  // Column reference: [table.]column or [table.]* → table id + column.
  const readRef = (toks: Toks): BuilderColumn | null => {
    if (toks.length === 1 && toks[0]!.text === '*') return { column: '*' };
    if (toks.length === 1 && isName(toks[0])) {
      const word = low(toks[0]);
      if (word && /^(null|true|false|current_\w+)$/.test(word)) return null;
      const col = unquoteIdent(toks[0]!.text);
      // Unqualified: attach to the only table when there is one.
      return q.tables.length === 1 ? { table: q.tables[0]!.id, column: col } : { column: col };
    }
    if (
      toks.length === 3 &&
      isName(toks[0]) &&
      toks[1]!.text === '.' &&
      (isName(toks[2]) || toks[2]!.text === '*')
    ) {
      const t = byRef.get(unquoteIdent(toks[0]!.text).toLowerCase());
      if (!t) return null;
      return { table: t.id, column: toks[2]!.text === '*' ? '*' : unquoteIdent(toks[2]!.text) };
    }
    return null;
  };
  const readColumn = (toks: Toks): BuilderColumn => {
    const fn = low(toks[0]);
    if (fn && toks[1]?.text === '(' && toks.at(-1)?.text === ')') {
      const inner = toks.slice(2, -1);
      const distinct = low(inner[0]) === 'distinct';
      const agg = (distinct && fn === 'count' ? 'countDistinct' : fn) as Aggregate;
      if ((AGGREGATES as readonly string[]).includes(agg) && (!distinct || fn === 'count')) {
        const arg = distinct ? inner.slice(1) : inner;
        if (agg === 'count' && arg.length === 1 && arg[0]!.text === '*')
          return { aggregate: 'count' };
        const ref = readRef(arg);
        if (ref && ref.column !== '*') return { ...ref, aggregate: agg };
      }
    }
    return readRef(toks) ?? { expression: text(toks) };
  };

  {
    const { parts, seps } = splitTop(from, (t) => t.text === ',' || low(t) === 'join');
    // Join keywords before JOIN sit at the end of the previous part.
    const joinType = (part: Toks): { type: JoinType | 'cross'; rest: Toks } => {
      const words = [];
      let end = part.length;
      while (
        end > 0 &&
        ['inner', 'left', 'right', 'full', 'outer', 'cross'].includes(low(part[end - 1]) ?? '')
      ) {
        words.unshift(low(part[end - 1])!);
        end--;
      }
      const type = words.includes('left')
        ? 'left'
        : words.includes('right')
          ? 'right'
          : words.includes('full')
            ? 'full'
            : words.includes('cross')
              ? 'cross'
              : 'inner';
      return { type, rest: part.slice(0, end) };
    };
    let pendingType: JoinType | 'cross' | ',' = ',';
    for (let p = 0; p < parts.length; p++) {
      const sep = seps[p];
      let part = parts[p]!;
      let nextType: JoinType | 'cross' | ',' = ',';
      if (sep && low(sep) === 'join') {
        const j = joinType(part);
        part = j.rest;
        nextType = j.type;
      }
      const { parts: tp } = splitTop(part, (t) => low(t) === 'on');
      if (tp.length > 2) return null;
      const t = readTable(tp[0]!);
      if (!t) return null;
      if (tp.length === 2) {
        if (pendingType === ',' || pendingType === 'cross') return null;
        const prev = new Set(q.tables.slice(0, -1).map((x) => x.id));
        const on: { left: string; right: string }[] = [];
        let other: string | undefined;
        for (const c of splitTop(tp[1]!, (x) => low(x) === 'and').parts) {
          const eq = splitTop(c, (x) => x.text === '=').parts;
          if (eq.length !== 2) return null;
          let a = readRef(eq[0]!);
          let b = readRef(eq[1]!);
          if (!a?.table || !b?.table || a.column === '*' || b.column === '*') return null;
          if (a.table === t.id) [a, b] = [b, a];
          if (b.table !== t.id || !prev.has(a.table!)) return null;
          if (other && other !== a.table) return null;
          other = a.table!;
          on.push({ left: a.column!, right: b.column! });
        }
        q.joins.push({
          id: `j${q.joins.length + 1}`,
          type: pendingType,
          left: other!,
          right: t.id,
          on,
        });
      } else if (pendingType !== ',' && pendingType !== 'cross') return null;
      pendingType = nextType;
    }
  }

  /* SELECT [DISTINCT] [TOP n] items */
  let sel = clauses.get('select')!;
  if (low(sel[0]) === 'distinct') {
    q.distinct = true;
    sel = sel.slice(1);
  } else if (low(sel[0]) === 'all') sel = sel.slice(1);
  if (low(sel[0]) === 'top') {
    if (sel[1]?.type !== 'number') return null;
    q.limit = Number(sel[1].text);
    sel = sel.slice(2);
  }
  if (!sel.length) return null;
  if (!(sel.length === 1 && sel[0]!.text === '*')) {
    for (const item of splitTop(sel, (t) => t.text === ',').parts) {
      if (!item.length) return null;
      let expr = item;
      let alias: string | undefined;
      const last = item.at(-1)!;
      if (item.length >= 2 && low(item.at(-2)) === 'as' && isName(last)) {
        alias = unquoteIdent(last.text);
        expr = item.slice(0, -2);
      } else if (
        item.length >= 2 &&
        isName(last) &&
        (item.at(-2)!.text === ')' || item.at(-2)!.type !== 'punct')
      ) {
        alias = unquoteIdent(last.text);
        expr = item.slice(0, -1);
      }
      q.columns.push({ ...readColumn(expr), ...(alias ? { alias } : {}) });
    }
  }

  /* WHERE / HAVING */
  const readConditions = (toks: Toks | undefined): BuilderCondition[] | null => {
    if (!toks) return [];
    const { parts, seps } = splitTop(toks, (t) => low(t) === 'and' || low(t) === 'or');
    const out: BuilderCondition[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      let found: { at: number; len: number; op: ConditionOp } | undefined;
      let d = 0;
      for (let k = 0; k < part.length && !found; k++) {
        if (part[k]!.text === '(') d++;
        if (part[k]!.text === ')') d--;
        if (d !== 0 || k === 0) continue;
        for (const [seq, op] of OPS) {
          if (seq.every((s, n) => (low(part[k + n]) ?? part[k + n]?.text) === s)) {
            found = { at: k, len: seq.length, op };
            break;
          }
        }
      }
      if (!found) return null;
      const right = part.slice(found.at + found.len);
      if ((found.op === 'IS NULL' || found.op === 'IS NOT NULL') !== !right.length) return null;
      let rightSql = text(right);
      if (found.op === 'IN') {
        if (right[0]?.text !== '(' || right.at(-1)?.text !== ')') return null;
        rightSql = sql.slice(right[0].end, right.at(-1)!.start).trim();
        if (/^\s*select\b/i.test(rightSql)) rightSql = text(right);
      }
      out.push({
        left: readColumn(part.slice(0, found.at)),
        op: found.op,
        right: rightSql,
        connector: i === 0 ? 'AND' : (seps[i - 1]!.text.toUpperCase() as 'AND' | 'OR'),
      });
    }
    return out;
  };
  const where = readConditions(clauses.get('where'));
  const having = readConditions(clauses.get('having'));
  if (!where || !having) return null;
  q.where = where;
  q.having = having;

  const group = clauses.get('group');
  if (group) q.groupBy = splitTop(group, (t) => t.text === ',').parts.map(readColumn);

  const order = clauses.get('order');
  if (order) {
    const aliases = new Set(q.columns.map((c) => c.alias?.toLowerCase()).filter(Boolean));
    for (const item of splitTop(order, (t) => t.text === ',').parts) {
      let dir: 'asc' | 'desc' = 'asc';
      let expr = item;
      const last = low(item.at(-1));
      if (last === 'asc' || last === 'desc') {
        dir = last;
        expr = item.slice(0, -1);
      }
      if (!expr.length) return null;
      if (
        expr.length === 1 &&
        isName(expr[0]) &&
        aliases.has(unquoteIdent(expr[0]!.text).toLowerCase())
      )
        q.orderBy.push({ alias: unquoteIdent(expr[0]!.text), dir });
      else q.orderBy.push({ ...readColumn(expr), dir });
    }
  }

  const limit = clauses.get('limit');
  if (limit) {
    if (limit.length !== 1 || limit[0]!.type !== 'number' || q.limit) return null;
    q.limit = Number(limit[0]!.text);
  }
  const fetch = clauses.get('fetch');
  if (fetch) {
    // FETCH FIRST|NEXT n ROW|ROWS ONLY
    const w = fetch.map((t) => low(t) ?? t.text);
    if (
      fetch.length !== 4 ||
      !['first', 'next'].includes(w[0]!) ||
      fetch[1]!.type !== 'number' ||
      w[3] !== 'only' ||
      q.limit
    )
      return null;
    q.limit = Number(fetch[1]!.text);
  }
  if (q.limit !== undefined && !(Number.isInteger(q.limit) && q.limit > 0)) return null;
  return q;
}
