import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { ERROR_CODES } from '@treedb/shared';
import { HttpError } from '../errors.js';

/**
 * SQLite file paths. The app runs as the signed-in user and may open any file that user can; the
 * path must be absolute and is resolved to its real path (symlinks followed).
 */
export class SqliteFilePolicy {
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
    return realOrParent(p, createIfMissing);
  }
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
