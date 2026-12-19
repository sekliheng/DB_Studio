import type {
  BuilderColumn,
  BuilderCondition,
  BuilderJoin,
  BuilderQuery,
  BuilderTable,
  JoinType,
} from '@dbstudio/shared';
import type { DmlDialect } from './dml.js';

/**
 * Renders the visual query builder's model as a SELECT for one engine. Free expressions and the
 * right-hand side of conditions are SQL as the user typed it; names are quoted by the dialect.
 */

const JOIN_SQL: Record<JoinType, string> = {
  inner: 'INNER JOIN',
  left: 'LEFT JOIN',
  right: 'RIGHT JOIN',
  full: 'FULL OUTER JOIN',
};
const MIRROR: Record<JoinType, JoinType> = {
  inner: 'inner',
  left: 'right',
  right: 'left',
  full: 'full',
};

export function buildQuery(d: DmlDialect, q: BuilderQuery): string {
  if (!q.tables.length) throw new Error('The query has no tables');
  const byId = new Map(q.tables.map((t) => [t.id, t]));
  const ref = (t: BuilderTable) => d.quoteIdent(t.alias || t.name);
  const tableSql = (t: BuilderTable) =>
    `${d.qualify({ schema: t.schema, database: t.database, name: t.name })}${t.alias ? ` ${d.quoteIdent(t.alias)}` : ''}`;

  const column = (c: BuilderColumn): string => {
    const t = c.table ? byId.get(c.table) : undefined;
    let sql: string;
    if (c.expression?.trim()) sql = c.expression.trim();
    else if (c.column === '*' || (!c.column && c.aggregate !== 'count'))
      sql = t ? `${ref(t)}.*` : '*';
    else if (!c.column) sql = '*';
    else sql = t ? `${ref(t)}.${d.quoteIdent(c.column)}` : d.quoteIdent(c.column);
    switch (c.aggregate) {
      case 'count':
        return `COUNT(${sql.endsWith('.*') ? '*' : sql})`;
      case 'countDistinct':
        return `COUNT(DISTINCT ${sql})`;
      case undefined:
        return sql;
      default:
        return `${c.aggregate.toUpperCase()}(${sql})`;
    }
  };
  const selectItem = (c: BuilderColumn) =>
    `${column(c)}${c.alias ? ` AS ${d.quoteIdent(c.alias)}` : ''}`;

  const conditions = (list: BuilderCondition[]) =>
    list
      .map((c, i) => {
        const left = column(c.left);
        const right = c.right.trim();
        let expr: string;
        if (c.op === 'IS NULL' || c.op === 'IS NOT NULL') expr = `${left} ${c.op}`;
        else if (c.op === 'IN') expr = `${left} IN ${right.startsWith('(') ? right : `(${right})`}`;
        else expr = `${left} ${c.op} ${right}`;
        return i === 0 ? expr : `${c.connector} ${expr}`;
      })
      .join(' ');

  // FROM: start at the first table and attach joins whose other side is already placed.
  const first = q.tables[0]!;
  const placed = new Set([first.id]);
  const clauses: { table: BuilderTable; type: JoinType; on: string[] }[] = [];
  const onSql = (j: BuilderJoin) => {
    const l = byId.get(j.left)!;
    const r = byId.get(j.right)!;
    return j.on.map(
      (p) => `${ref(l)}.${d.quoteIdent(p.left)} = ${ref(r)}.${d.quoteIdent(p.right)}`,
    );
  };
  const extraWhere: string[] = [];
  let pending = q.joins.filter((j) => byId.has(j.left) && byId.has(j.right));
  while (pending.length) {
    const next = pending.find((j) => placed.has(j.left) || placed.has(j.right));
    if (!next) {
      // A join between tables not connected to the first one: start from its left table.
      const j = pending[0]!;
      clauses.push({ table: byId.get(j.left)!, type: 'inner', on: [] });
      placed.add(j.left);
      continue;
    }
    pending = pending.filter((j) => j !== next);
    const on = onSql(next);
    if (placed.has(next.left) && placed.has(next.right)) {
      // Both sides already joined: add the condition to the later of the two clauses.
      const clause = [...clauses]
        .reverse()
        .find((c) => c.table.id === next.left || c.table.id === next.right);
      if (clause) clause.on.push(...on);
      else extraWhere.push(...on);
      continue;
    }
    const newSide = placed.has(next.left) ? next.right : next.left;
    clauses.push({
      table: byId.get(newSide)!,
      type: newSide === next.right ? next.type : MIRROR[next.type],
      on,
    });
    placed.add(newSide);
  }
  for (const t of q.tables)
    if (!placed.has(t.id)) clauses.push({ table: t, type: 'inner', on: [] });

  const from = [
    tableSql(first),
    ...clauses.map((c) =>
      c.on.length
        ? `${JOIN_SQL[c.type]} ${tableSql(c.table)} ON ${c.on.join(' AND ')}`
        : `CROSS JOIN ${tableSql(c.table)}`,
    ),
  ].join('\n  ');

  const top = q.limit && d.top ? `TOP ${q.limit} ` : '';
  const cols = q.columns.length ? q.columns.map(selectItem).join(',\n       ') : '*';
  let sql = `SELECT ${q.distinct ? 'DISTINCT ' : ''}${top}${cols}\nFROM ${from}`;
  const where = [q.where.length ? conditions(q.where) : '', ...extraWhere].filter(Boolean);
  if (where.length)
    sql += `\nWHERE ${where.length > 1 ? where.map((w) => `(${w})`).join(' AND ') : where[0]}`;
  if (q.groupBy.length) sql += `\nGROUP BY ${q.groupBy.map(column).join(', ')}`;
  if (q.having.length) sql += `\nHAVING ${conditions(q.having)}`;
  if (q.orderBy.length)
    sql += `\nORDER BY ${q.orderBy.map((o) => `${o.alias && !o.column && !o.expression ? d.quoteIdent(o.alias) : column(o)}${o.dir === 'desc' ? ' DESC' : ''}`).join(', ')}`;
  if (q.limit && !d.top)
    sql += d.page ? `\nFETCH FIRST ${q.limit} ROWS ONLY` : `\nLIMIT ${q.limit}`;
  return sql;
}
