import { significant, tokenize, type Dialect } from './lexer.js';

export type StatementKind = 'select' | 'write' | 'ddl' | 'transaction' | 'session' | 'other';

export interface Classification {
  kind: StatementKind;
  /** First keyword, upper-cased (SELECT, UPDATE, …). */
  verb: string;
  /** Statements that always need confirmation, with the reason. */
  destructive?: 'drop' | 'truncate' | 'deleteWithoutWhere' | 'updateWithoutWhere';
  /** May return rows (SELECT, SHOW, RETURNING, …). */
  returnsRows: boolean;
}

const READ = new Set([
  'SELECT',
  'SHOW',
  'DESCRIBE',
  'DESC',
  'EXPLAIN',
  'VALUES',
  'TABLE',
  'PRAGMA',
  'HELP',
]);
const WRITE = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'MERGE',
  'REPLACE',
  'UPSERT',
  'COPY',
  'LOAD',
  'CALL',
  'EXEC',
  'EXECUTE',
  'DO',
  'HANDLER',
  'LOCK',
  'UNLOCK',
]);
const DDL = new Set([
  'CREATE',
  'ALTER',
  'DROP',
  'TRUNCATE',
  'RENAME',
  'COMMENT',
  'GRANT',
  'REVOKE',
  'ANALYZE',
  'OPTIMIZE',
  'REPAIR',
  'VACUUM',
  'REINDEX',
  'CLUSTER',
  'REFRESH',
  'SECURITY',
  'IMPORT',
  'PURGE',
  'FLUSH',
  'KILL',
  'RESET',
  'INSTALL',
  'UNINSTALL',
]);
const TX = new Set([
  'BEGIN',
  'START',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'END',
  'ABORT',
  'XA',
]);
const SESSION = new Set([
  'SET',
  'USE',
  'DECLARE',
  'PREPARE',
  'DEALLOCATE',
  'DISCARD',
  'LISTEN',
  'NOTIFY',
  'UNLISTEN',
  'CHECKPOINT',
  'CHECK',
  'CHECKSUM',
]);

/** Classify one statement (already split). Comments and leading parentheses are ignored. */
export function classifyStatement(sql: string, dialect?: Dialect): Classification {
  const toks = significant(tokenize(sql, dialect));
  const words = toks.filter((t) => t.type === 'word').map((t) => t.text.toUpperCase());
  const first = toks.find((t) => t.type === 'word');
  const verb = first ? first.text.toUpperCase() : '';
  const has = (w: string) => words.includes(w);

  let kind: StatementKind = 'other';
  if (verb === 'WITH') {
    // CTE: the main verb is the first DML keyword after the CTE bodies at depth 0.
    kind = mainVerbAfterWith(toks) ?? 'select';
  } else if (READ.has(verb)) kind = 'select';
  else if (WRITE.has(verb)) kind = 'write';
  else if (DDL.has(verb)) kind = 'ddl';
  else if (TX.has(verb)) kind = 'transaction';
  else if (SESSION.has(verb)) kind = 'session';
  // EXPLAIN ANALYZE of a write runs the write.
  if (verb === 'EXPLAIN' && has('ANALYZE') && (has('INSERT') || has('UPDATE') || has('DELETE')))
    kind = 'write';
  // SELECT … INTO new_table creates a table.
  if (
    verb === 'SELECT' &&
    (dialect === 'mssql' || dialect === 'postgres') &&
    depth0Has(toks, 'INTO')
  )
    kind = 'write';

  let destructive: Classification['destructive'];
  if (verb === 'DROP') destructive = 'drop';
  else if (verb === 'TRUNCATE') destructive = 'truncate';
  else if (verb === 'DELETE' && !depth0Has(toks, 'WHERE')) destructive = 'deleteWithoutWhere';
  else if (verb === 'UPDATE' && !depth0Has(toks, 'WHERE')) destructive = 'updateWithoutWhere';
  else if (verb === 'ALTER' && has('DROP')) destructive = 'drop';

  const returnsRows =
    kind === 'select' ||
    has('RETURNING') ||
    has('OUTPUT') ||
    verb === 'CALL' ||
    verb === 'EXEC' ||
    verb === 'EXECUTE';
  return { kind, verb, destructive, returnsRows };
}

function depth0Has(toks: ReturnType<typeof significant>, word: string): boolean {
  let depth = 0;
  for (const t of toks) {
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    else if (depth === 0 && t.type === 'word' && t.text.toUpperCase() === word) return true;
  }
  return false;
}

function mainVerbAfterWith(toks: ReturnType<typeof significant>): StatementKind | undefined {
  // PostgreSQL data-modifying CTE: WITH x AS (DELETE … RETURNING …) SELECT … writes.
  const cteWrites = toks.some(
    (t, i) =>
      toks[i - 1]?.text === '(' &&
      /^(INSERT|UPDATE|DELETE|MERGE)$/i.test(t.text) &&
      toks[i + 1]?.text !== '(' &&
      t.type === 'word',
  );
  if (cteWrites) return 'write';
  let depth = 0;
  for (const t of toks) {
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    else if (depth === 0 && t.type === 'word') {
      const w = t.text.toUpperCase();
      if (w === 'SELECT' || w === 'VALUES' || w === 'TABLE') return 'select';
      if (w === 'INSERT' || w === 'UPDATE' || w === 'DELETE' || w === 'MERGE') return 'write';
    }
  }
  return undefined;
}

/** True when running this needs a writable connection. */
export function isWrite(c: Classification): boolean {
  return c.kind === 'write' || c.kind === 'ddl';
}
