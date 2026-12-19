import { statementAt, type Dialect } from '@dbstudio/sql-tools';

export interface Insertion {
  at: number;
  before: string;
  after: string;
}

/**
 * Where a new statement goes: after the one at `offset`, kept apart from its neighbours so that
 * neither of them changes meaning.
 */
export function insertionAfter(
  script: string,
  offset: number,
  text: string,
  dialect: Dialect,
): Insertion {
  const stmt = statementAt(script, offset, dialect);
  let at = offset;
  let before = '';
  if (stmt) {
    const tail = /^\s*;/.exec(script.slice(stmt.end))?.[0];
    at = stmt.end + (tail?.length ?? 0);
    const ended = tail !== undefined || stmt.sql.trimEnd().endsWith(';');
    // After a line comment the semicolon needs a line of its own.
    const comment = /(--|#)[^\n]*$/.test(script.slice(0, at));
    before = `${ended ? '' : comment ? '\n;' : ';'}\n\n`;
  }
  const rest = script.slice(at);
  const after = rest.trim()
    ? `${/;\s*$/.test(text) ? '' : '\n;'}${/^\s*\n/.test(rest) ? '' : '\n'}`
    : '';
  return { at, before, after };
}
