import { NotSupportedError } from '../common/errors.js';
import type { DdlGenerator, ObjectRef, TriggerDesign, ViewDef } from '../types.js';
import { sqliteDdl } from './ddl.js';

const { quoteIdent, qualify } = sqliteDdl;

/** SQLite has no CREATE OR REPLACE VIEW: an edited view is dropped and re-created. */
export function sqliteCreateView(v: ViewDef, opts: { replace?: ObjectRef } = {}): string[] {
  const out: string[] = [];
  if (opts.replace) out.push(`DROP VIEW IF EXISTS ${qualify(opts.replace)}`);
  out.push(`CREATE VIEW ${qualify(v)} AS\n${v.definition.trim().replace(/;\s*$/, '')}`);
  return out;
}

export function sqliteCreateTrigger(
  t: TriggerDesign,
  opts: { replace?: ObjectRef } = {},
): string[] {
  const out: string[] = [];
  if (opts.replace) out.push(`DROP TRIGGER IF EXISTS ${qualify(opts.replace)}`);
  const event = t.events[0] ?? 'INSERT';
  const of =
    event === 'UPDATE' && t.updateColumns?.length
      ? ` OF ${t.updateColumns.map(quoteIdent).join(', ')}`
      : '';
  const when = t.when?.trim() ? `\nWHEN ${t.when.trim()}` : '';
  let body = t.body.trim();
  // Accept a body typed with or without BEGIN … END; every statement inside needs a semicolon.
  body = body
    .replace(/^BEGIN\b/i, '')
    .replace(/\bEND\s*;?\s*$/i, '')
    .trim();
  if (body && !body.endsWith(';')) body += ';';
  out.push(
    `CREATE TRIGGER ${qualify(t)} ${t.timing} ${event}${of} ON ${quoteIdent(t.table)} FOR EACH ROW${when}\nBEGIN\n  ${body.replace(/\n/g, '\n  ')}\nEND`,
  );
  return out;
}

const unsupported = (what: string) => () => {
  throw new NotSupportedError(what, 'sqlite');
};

/** Object kinds SQLite does not have. The UI hides them through `capabilities`. */
export const sqliteUnsupported: Pick<
  DdlGenerator,
  | 'buildCreateRoutine'
  | 'buildCreateEvent'
  | 'buildSaveSequence'
  | 'buildSaveUser'
  | 'buildPrivilegeChanges'
> = {
  buildCreateRoutine: unsupported('Functions and procedures'),
  buildCreateEvent: unsupported('Events'),
  buildSaveSequence: unsupported('Sequences'),
  buildSaveUser: unsupported('Users'),
  buildPrivilegeChanges: unsupported('Privileges'),
};
