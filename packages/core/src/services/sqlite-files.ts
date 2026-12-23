import { mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ERROR_CODES } from '@dbstudio/shared';
import { HttpError } from '../errors.js';

/**
 * Where SQLite connections may open files. The server opens files on its own disk, so in server
 * mode they are limited to configured folders (symlinks are resolved before the check). The
 * desktop app runs as the signed-in user and may open any file that user can.
 */
export class SqliteFilePolicy {
  readonly #roots: string[] | 'any';

  constructor(dirs: string[] | 'any') {
    if (dirs === 'any') {
      this.#roots = 'any';
      return;
    }
    this.#roots = dirs.map((d) => {
      const abs = resolve(d);
      mkdirSync(abs, { recursive: true });
      return realpathSync(abs);
    });
  }

  /** The folders shown to users, or undefined when any path is allowed. */
  get folders(): string[] | undefined {
    return this.#roots === 'any' ? undefined : this.#roots;
  }

  /** Check a requested path and return the real path to open. */
  check(path: string | undefined, createIfMissing: boolean): string {
    const p = path?.trim() ?? '';
    if (p === ':memory:') return p;
    if (!p || !isAbsolute(p))
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        'Enter the absolute path of the SQLite file.',
      );
    const real = realOrParent(p, createIfMissing);
    if (this.#roots === 'any') return real;
    if (this.#roots.some((root) => within(root, real))) return real;
    throw new HttpError(
      403,
      ERROR_CODES.FORBIDDEN,
      `SQLite files must be inside ${this.#roots.join(' or ')} on the server. An administrator can change this with SQLITE_DIRS.`,
    );
  }
}

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

/** Real path of the file, or of its folder plus the file name when it does not exist yet. */
function realOrParent(path: string, createIfMissing: boolean): string {
  try {
    return realpathSync(path);
  } catch {
    try {
      return join(realpathSync(dirname(path)), basename(path));
    } catch {
      // No folder: nothing can be opened; the driver reports the missing file.
      if (!createIfMissing) return resolve(path);
      throw new HttpError(
        400,
        ERROR_CODES.VALIDATION,
        `The folder ${dirname(path)} does not exist.`,
      );
    }
  }
}
