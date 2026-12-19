import type { ServerVariable } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import { checkId, checkVariableName, text } from '../common/monitor.js';
import type { DriverSession, ServerMonitor } from '../types.js';
import type { SqliteSession } from './session.js';

/** PRAGMAs shown as "variables" (read-only: most only apply to the connection that sets them). */
const PRAGMAS = [
  'application_id',
  'auto_vacuum',
  'busy_timeout',
  'cache_size',
  'encoding',
  'foreign_keys',
  'freelist_count',
  'journal_mode',
  'journal_size_limit',
  'locking_mode',
  'max_page_count',
  'mmap_size',
  'page_count',
  'page_size',
  'schema_version',
  'secure_delete',
  'synchronous',
  'temp_store',
  'user_version',
  'wal_autocheckpoint',
];

/** SQLite has no server: only the database file's PRAGMA values are listed. */
export function sqliteMonitor(as: (s: DriverSession) => SqliteSession): ServerMonitor {
  const none = () => {
    throw new DriverError({ message: 'SQLite has no server sessions', code: 'NOT_SUPPORTED' });
  };
  return {
    listProcesses: async () => none(),
    buildKill: (id) => {
      checkId(id, /^$/);
      return [];
    },
    async listVariables(s) {
      const sess = as(s);
      const out: ServerVariable[] = [];
      for (const p of PRAGMAS) {
        const [row] = sess.rows(`PRAGMA ${p}`);
        out.push({
          name: p,
          value: text(row ? Object.values(row)[0] : undefined) ?? '',
          editable: false,
        });
      }
      out.push({
        name: 'sqlite_version',
        value: text(Object.values(sess.rows('SELECT sqlite_version() AS v')[0] ?? {})[0]) ?? '',
        editable: false,
      });
      return out;
    },
    buildSetVariable: (name) => {
      checkVariableName(name);
      throw new DriverError({
        message: 'SQLite PRAGMAs are not changed here',
        code: 'NOT_SUPPORTED',
      });
    },
    getStatus: async () => none(),
  };
}
