import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, lt } from 'drizzle-orm';
import { ERROR_CODES, MAX_UPLOAD_BYTES, type StoredFile } from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { files, type FileRow } from '../db/schema.js';
import { HttpError } from '../errors.js';

const HOUR = 3600_000;

export function toStoredFile(r: FileRow): StoredFile {
  return {
    id: r.id,
    name: r.name,
    size: r.size,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
  };
}

/** Keep a file name safe for Content-Disposition and file systems. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- control characters are not allowed in names
  const clean = base.replace(/[\u0000-\u001f"<>|:*?]/g, '_').trim();
  return (clean || 'file').slice(0, 200);
}

/**
 * Uploaded import sources and generated exports. Bytes live in `<dir>/<id>` (no user-chosen path
 * ever reaches the file system); the name, owner and expiry are rows in the app DB.
 */
/** Expiry of files kept until deleted (backups). */
export const KEEP_FOREVER = new Date('9999-12-31T00:00:00Z');

export class FileStore {
  readonly #dir: string;
  readonly #timer: NodeJS.Timeout;

  constructor(
    private readonly db: AppDb,
    dir: string,
    private readonly ttl: { uploadHours: number; exportHours: number },
  ) {
    this.#dir = resolve(dir);
    this.#timer = setInterval(() => void this.purgeExpired().catch(() => undefined), HOUR);
    this.#timer.unref();
  }

  async init(): Promise<void> {
    await mkdir(join(this.#dir, 'tmp'), { recursive: true });
  }

  pathOf(id: string): string {
    return join(this.#dir, id);
  }

  /** A scratch path for a job's intermediate files; the caller removes it. */
  tempPath(name: string): string {
    return join(this.#dir, 'tmp', name);
  }

  /** Store an upload stream, refusing anything past MAX_UPLOAD_BYTES. */
  async upload(ownerId: string, name: string, body: Readable): Promise<StoredFile> {
    const [row] = await this.db
      .insert(files)
      .values({
        ownerId,
        name: safeFileName(name),
        origin: 'upload',
        expiresAt: new Date(Date.now() + this.ttl.uploadHours * HOUR),
      })
      .returning();
    const path = this.pathOf(row!.id);
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        if (size > MAX_UPLOAD_BYTES)
          done(new HttpError(413, ERROR_CODES.VALIDATION, 'The file is larger than 2 GB'));
        else done(null, chunk);
      },
    });
    try {
      await pipeline(body, limit, createWriteStream(path));
    } catch (err) {
      await this.#remove(row!.id);
      throw err;
    }
    const [done] = await this.db
      .update(files)
      .set({ size })
      .where(eq(files.id, row!.id))
      .returning();
    return toStoredFile(done!);
  }

  /** Register a finished export written to `tempFile` (moved into the store). */
  async adopt(
    ownerId: string,
    name: string,
    tempFile: string,
    opts: { origin?: 'export' | 'backup'; keep?: boolean } = {},
  ): Promise<StoredFile> {
    const { size } = await stat(tempFile);
    const [row] = await this.db
      .insert(files)
      .values({
        ownerId,
        name: safeFileName(name),
        size,
        origin: opts.origin ?? 'export',
        // Backups are kept until deleted.
        expiresAt: opts.keep ? KEEP_FOREVER : new Date(Date.now() + this.ttl.exportHours * HOUR),
      })
      .returning();
    await rename(tempFile, this.pathOf(row!.id));
    return toStoredFile(row!);
  }

  async get(ownerId: string, id: string): Promise<FileRow> {
    const [row] = await this.db
      .select()
      .from(files)
      .where(and(eq(files.id, id), eq(files.ownerId, ownerId)));
    if (!row || row.expiresAt.getTime() < Date.now())
      throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'File not found (it may have expired)');
    return row;
  }

  open(id: string): Readable {
    return createReadStream(this.pathOf(id));
  }

  async delete(ownerId: string, id: string): Promise<void> {
    await this.get(ownerId, id);
    await this.#remove(id);
  }

  async purgeExpired(): Promise<number> {
    const old = await this.db
      .delete(files)
      .where(lt(files.expiresAt, new Date()))
      .returning({ id: files.id });
    await Promise.all(old.map((r) => rm(this.pathOf(r.id), { force: true })));
    return old.length;
  }

  close(): void {
    clearInterval(this.#timer);
  }

  async #remove(id: string): Promise<void> {
    await this.db.delete(files).where(eq(files.id, id));
    await rm(this.pathOf(id), { force: true });
  }
}
