import { createWriteStream, type WriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createGzip, type Gzip } from 'node:zlib';
import { scriptStatement, type Dialect } from '@dbstudio/sql-tools';
import type { StoredFile } from '@dbstudio/shared';
import type { JobRun } from '../jobs/executor.js';

/**
 * A SQL script written while a job runs (sync scripts, backups), stored in the file store when
 * done. Statements are terminated the way the engine's own client expects.
 */
export class ScriptFile {
  readonly path: string;
  readonly #file: WriteStream;
  readonly #out: WriteStream | Gzip;
  #failed: Error | undefined;

  constructor(
    private readonly ctx: JobRun,
    private readonly dialect: Dialect,
    opts: { gzip?: boolean } = {},
  ) {
    this.path = ctx.files.tempPath(`${ctx.id}-${Date.now()}.sql${opts.gzip ? '.gz' : ''}`);
    this.#file = createWriteStream(this.path);
    this.#file.on('error', (e) => (this.#failed = e));
    if (opts.gzip) {
      const gz = createGzip();
      gz.pipe(this.#file);
      this.#out = gz;
    } else this.#out = this.#file;
  }

  async #write(text: string): Promise<void> {
    if (this.#failed) throw this.#failed;
    if (!this.#out.write(text)) await new Promise<void>((r) => this.#out.once('drain', () => r()));
  }

  /** `-- ` comment lines (newlines in `text` start new comment lines). */
  comment(text: string): Promise<void> {
    return this.#write(
      `${text
        .split(/\r?\n/)
        .map((l) => `-- ${l}`)
        .join('\n')}\n`,
    );
  }

  async statements(stmts: string[]): Promise<void> {
    if (stmts.length)
      await this.#write(stmts.map((s) => scriptStatement(s, this.dialect)).join(''));
  }

  async blank(): Promise<void> {
    await this.#write('\n');
  }

  async #close(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#file.once('finish', resolve);
      this.#file.once('error', reject);
      this.#out.end();
    });
  }

  async finish(
    name: string,
    opts: { origin?: 'export' | 'backup'; keep?: boolean } = {},
  ): Promise<StoredFile> {
    await this.#close();
    if (this.#failed) throw this.#failed;
    return this.ctx.files.adopt(this.ctx.user.id, name, this.path, opts);
  }

  async discard(): Promise<void> {
    await this.#close().catch(() => undefined);
    await rm(this.path, { force: true });
  }
}
