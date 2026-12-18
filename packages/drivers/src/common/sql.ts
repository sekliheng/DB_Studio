/** Single-quote a string literal (standard SQL: double the quotes). */
export function quoteLiteral(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

export function joinStatements(stmts: string[]): string {
  return stmts.map((s) => (s.trimEnd().endsWith(';') ? s : `${s};`)).join('\n\n');
}

/** Render a column type with its length/precision, e.g. varchar(100), numeric(10,2). */
export function typeWithSize(t: {
  dataType: string;
  length?: number;
  precision?: number;
  scale?: number;
}): string {
  if (t.length != null) return `${t.dataType}(${t.length})`;
  if (t.precision != null && t.scale != null) return `${t.dataType}(${t.precision},${t.scale})`;
  if (t.precision != null) return `${t.dataType}(${t.precision})`;
  return t.dataType;
}
